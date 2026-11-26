#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--mcp") {
        kuro_fufu_lib::run_mcp_stdio();
        return;
    }
    kuro_fufu_lib::run();
}
