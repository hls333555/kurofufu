#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--hook") {
        kuro_fufu_lib::run_companion_hook(&args[1..]);
        return;
    }
    if args.iter().any(|a| a == "--mcp") {
        if !kuro_fufu_lib::run_mcp_stdio() {
            eprintln!("MCP is disabled in this build.");
            std::process::exit(1);
        }
        return;
    }
    kuro_fufu_lib::run();
}
