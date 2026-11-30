#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--mcp") {
        if !kuro_fufu_lib::run_mcp_stdio() {
            eprintln!("MCP is disabled in this build.");
            std::process::exit(1);
        }
        return;
    }
    kuro_fufu_lib::run();
}
