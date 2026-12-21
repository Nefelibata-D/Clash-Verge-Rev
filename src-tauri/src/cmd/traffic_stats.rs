use super::{CmdResult, StringifyErr as _};
use crate::core::traffic_stats::{self, TrafficStatsSnapshot};

#[tauri::command]
#[specta::specta]
pub async fn get_traffic_stats_snapshot() -> CmdResult<TrafficStatsSnapshot> {
    Ok(traffic_stats::get_snapshot().await)
}

#[tauri::command]
#[specta::specta]
pub fn save_traffic_node_cycle_rule(node_name: String, reset_day: Option<u32>) -> CmdResult<()> {
    traffic_stats::save_node_cycle_rule(node_name, reset_day).stringify_err()
}

#[tauri::command]
#[specta::specta]
pub fn clear_traffic_stats(clear_cycle_rules: Option<bool>) -> CmdResult<()> {
    traffic_stats::clear_records(clear_cycle_rules.unwrap_or(false));
    Ok(())
}
