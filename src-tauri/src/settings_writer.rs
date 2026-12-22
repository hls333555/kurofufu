//! Serialize storage work without holding the live settings lock across I/O.
//! The worker never calls window APIs, so an exit barrier cannot wait on the UI.
use crate::config::{try_save_settings, AppSettings};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};

type Job = Box<dyn FnOnce(&Mutex<AppSettings>) + Send>;

pub(crate) struct SettingsWriter {
    jobs: mpsc::Sender<Job>,
    dirty: Arc<AtomicBool>,
}

impl SettingsWriter {
    pub fn start(settings: Arc<Mutex<AppSettings>>) -> Self {
        let (jobs, receiver) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("settings-io".into())
            .spawn(move || {
                for job in receiver {
                    job(&settings);
                }
            })
            .expect("could not start settings writer");
        Self {
            jobs,
            dirty: Arc::new(AtomicBool::new(false)),
        }
    }

    // Call while editing the live state. A burst of changes needs at most
    // one pending save in addition to the write already in progress.
    pub fn save(&self) {
        self.save_with(try_save_settings);
    }

    fn save_with(&self, write: impl FnOnce(&AppSettings) -> std::io::Result<()> + Send + 'static) {
        if self.dirty.swap(true, Ordering::AcqRel) {
            return;
        }
        let dirty = self.dirty.clone();
        self.submit(move |live| {
            let snapshot = {
                let settings = live.lock().unwrap();
                dirty.store(false, Ordering::Release);
                settings.clone()
            };
            if let Err(error) = write(&snapshot) {
                eprintln!("Could not save settings: {error}");
            }
        });
    }

    fn submit(&self, job: impl FnOnce(&Mutex<AppSettings>) + Send + 'static) {
        if self.jobs.send(Box::new(job)).is_err() {
            eprintln!("Settings worker is unavailable");
        }
    }

    // Acknowledged edits (quota, key selection, application binding) use the
    // same queue. Commit only their own fields after the write succeeds.
    pub async fn checked<T: Send + 'static>(
        &self,
        edit: impl FnOnce(&Mutex<AppSettings>) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        self.submit(move |live| {
            let _ = tx.try_send(edit(live));
        });
        rx.recv().await.ok_or("Settings worker is unavailable")?
    }

    // Only called by background file watchers. If a local edit arrived
    // during the read, its pending write has priority over the old file.
    pub fn reload<T: Send + 'static>(
        &self,
        read: impl FnOnce() -> AppSettings + Send + 'static,
        apply: impl FnOnce(&mut AppSettings, AppSettings) -> T + Send + 'static,
    ) -> Option<T> {
        let (tx, rx) = mpsc::channel();
        let dirty = self.dirty.clone();
        self.submit(move |live| {
            let disk = read();
            let mut settings = live.lock().unwrap();
            if !dirty.load(Ordering::Acquire) {
                let _ = tx.send(apply(&mut settings, disk));
            }
        });
        rx.recv().ok()
    }

    pub fn flush(&self) {
        let (tx, rx) = mpsc::channel();
        self.submit(move |_| {
            let _ = tx.send(());
        });
        let _ = rx.recv();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn slow_save_releases_live_state_coalesces_drag_events_and_flushes_last_position() {
        let live = Arc::new(Mutex::new(AppSettings::default()));
        let writer = SettingsWriter::start(live.clone());
        let (started, wait) = mpsc::channel();
        let (resume, blocked) = mpsc::channel();
        let (saved, records) = mpsc::channel();
        let caller = std::thread::current().id();
        writer.save_with(move |_| {
            started.send(std::thread::current().id()).unwrap();
            blocked.recv_timeout(Duration::from_secs(3)).unwrap();
            Ok(())
        });
        assert_ne!(wait.recv_timeout(Duration::from_secs(3)).unwrap(), caller);
        for x in 1..=100 {
            let mut s = live.try_lock().expect("disk write held settings");
            s.x = Some(x);
            let saved = saved.clone();
            writer.save_with(move |snapshot| {
                saved.send(snapshot.x).unwrap();
                Ok(())
            });
        }
        resume.send(()).unwrap();
        writer.flush();
        assert_eq!(records.try_iter().collect::<Vec<_>>(), [Some(100)]);
    }

    #[test]
    fn stale_watcher_read_cannot_undo_an_edit_or_reapply_old_consent() {
        let live = Arc::new(Mutex::new(AppSettings::default()));
        let writer = SettingsWriter::start(live.clone());
        let (start, reading) = mpsc::channel();
        let (resume, wait) = mpsc::channel();
        std::thread::scope(|scope| {
            let reload = scope.spawn(|| {
                writer.reload(
                    move || {
                        start.send(()).unwrap();
                        wait.recv_timeout(Duration::from_secs(3)).unwrap();
                        AppSettings {
                            allow_codex_quota_http: true,
                            ..Default::default()
                        }
                    },
                    |s, disk| *s = disk,
                )
            });
            reading.recv_timeout(Duration::from_secs(3)).unwrap();
            {
                let mut s = live.try_lock().expect("watcher held settings during read");
                s.x = Some(42);
                writer.save_with(|_| Ok(()));
            }
            resume.send(()).unwrap();
            assert!(reload.join().unwrap().is_none());
        });
        writer.flush();
        assert_eq!(live.lock().unwrap().x, Some(42));
        assert!(!live.lock().unwrap().allow_codex_quota_http);
        assert_eq!(writer.reload(AppSettings::default, |_, _| 1), Some(1));
    }

    #[test]
    fn checked_writes_report_errors_and_next_save_uses_the_committed_state() {
        let live = Arc::new(Mutex::new(AppSettings::default()));
        let writer = SettingsWriter::start(live.clone());
        tauri::async_runtime::block_on(async {
            let error = writer.checked(|_| Err::<(), _>("disk full".into())).await;
            assert_eq!(error.as_ref().map_err(String::as_str), Err("disk full"));
            writer
                .checked(|live| {
                    live.lock().unwrap().quick_launch_app = Some("example".into());
                    Ok(())
                })
                .await
                .unwrap();
        });
        let (saved, result) = mpsc::channel();
        writer.save_with(move |s| {
            saved.send(s.quick_launch_app.clone()).unwrap();
            Ok(())
        });
        writer.flush();
        assert_eq!(result.try_recv().unwrap().as_deref(), Some("example"));
    }
}
