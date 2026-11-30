use serde_json::Value;
use std::io::Write;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[test]
fn mcp_cli_honors_the_build_flag() {
    let features: Value = serde_json::from_str(include_str!("../../src/features.json")).unwrap();
    let enabled = features["mcp"].as_bool().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_KuroFufu"))
        .arg("--mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("start KuroFufu CLI");

    let request = concat!(r#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#, "\n");
    let sent = child.stdin.take().unwrap().write_all(request.as_bytes());
    if enabled {
        sent.expect("send the MCP initialize request");
    }

    let deadline = Instant::now() + Duration::from_secs(10);
    while child.try_wait().expect("poll KuroFufu CLI").is_none() {
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!("KuroFufu --mcp did not exit after stdin closed");
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let output = child.wait_with_output().expect("read KuroFufu CLI output");
    if enabled {
        assert!(output.status.success());
        let response: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(response["result"]["serverInfo"]["name"], "kurofufu");
    } else {
        assert_eq!(output.status.code(), Some(1));
        assert!(output.stdout.is_empty());
        assert_eq!(
            String::from_utf8_lossy(&output.stderr).trim(),
            "MCP is disabled in this build."
        );
    }
}
