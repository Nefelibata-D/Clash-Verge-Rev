use crate::core::handle;
use crate::process::AsyncHandler;
use crate::utils::dirs;
use anyhow::{Context, Result};
use clash_verge_logging::{Type, logging};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead as _, BufReader};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri_plugin_mihomo::models::WsConnectionId;
use tokio::sync::mpsc;

const TRAFFIC_STATS_FILENAME: &str = "traffic_stats.json";
const NODE_RESET_DAYS_COMMENT_PREFIX: &str = "# x-node-reset-days:";
const HEADER_SCAN_MAX_LINES: usize = 20;
const FLUSH_INTERVAL: Duration = Duration::from_secs(300);
const TOPOLOGY_REFRESH_INTERVAL: Duration = Duration::from_secs(30);
const RECONNECT_DELAY: Duration = Duration::from_secs(3);
const STALE_TIMEOUT: Duration = Duration::from_secs(15);
const RETENTION_DAYS: i64 = 90;
const HOUR_MS: i64 = 3_600_000;
const WS_BUFFER_SIZE: usize = 8;
const MAX_NODE_RESOLVE_HOPS: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrafficSampleDto {
    pub hour_ts: f64,
    pub node_name: String,
    pub process_name: String,
    pub process_path: String,
    pub upload: f64,
    pub download: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NodeCycleRuleDto {
    pub node_name: String,
    pub reset_day: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChainedNodeDto {
    pub node_name: String,
    pub via_group: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrafficStatsSnapshot {
    pub samples: Vec<TrafficSampleDto>,
    pub cycle_rules: Vec<NodeCycleRuleDto>,
    pub chained_nodes: Vec<ChainedNodeDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct BucketKey {
    hour_ts: i64,
    node_name: String,
    process_name: String,
}

#[derive(Debug, Clone, Default)]
struct BucketTotals {
    upload: u64,
    download: u64,
    process_path: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct PersistedStatsFile {
    version: u32,
    samples: Vec<PersistedSample>,
    cycle_rules: HashMap<String, u32>,
}

#[derive(Debug, Serialize, Deserialize)]
struct PersistedSample {
    h: i64,
    n: String,
    p: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pp: String,
    u: u64,
    d: u64,
}

#[derive(Default)]
struct StoreState {
    buckets: HashMap<BucketKey, BucketTotals>,
    cycle_rules: HashMap<String, u32>,
    dirty: bool,
}

struct TrafficStatsManager {
    state: RwLock<StoreState>,
    file_path: Option<PathBuf>,
    started: AtomicBool,
}

#[derive(Deserialize)]
struct ConnectionsWsPayload {
    #[serde(default)]
    connections: Option<Vec<WsConnectionItem>>,
}

#[derive(Deserialize)]
struct WsConnectionItem {
    id: String,
    #[serde(default)]
    upload: u64,
    #[serde(default)]
    download: u64,
    #[serde(default)]
    chains: Vec<String>,
    #[serde(default)]
    metadata: WsConnectionMetadata,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct WsConnectionMetadata {
    #[serde(default)]
    process: String,
    #[serde(default)]
    process_path: String,
    #[serde(rename = "type", default)]
    conn_type: String,
    #[serde(rename = "sourceIP", default)]
    source_ip: String,
}

static MANAGER: OnceLock<TrafficStatsManager> = OnceLock::new();

fn manager() -> &'static TrafficStatsManager {
    MANAGER.get_or_init(|| {
        let file_path = dirs::app_home_dir()
            .ok()
            .map(|dir| dir.join(TRAFFIC_STATS_FILENAME));
        let initial = file_path
            .as_deref()
            .and_then(|path| load_from_disk(path).ok())
            .unwrap_or_default();
        TrafficStatsManager {
            state: RwLock::new(initial),
            file_path,
            started: AtomicBool::new(false),
        }
    })
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

const fn align_to_hour(ts_ms: i64) -> i64 {
    ts_ms - ts_ms.rem_euclid(HOUR_MS)
}

fn is_loopback_ip(ip: &str) -> bool {
    let trimmed = ip.trim();
    trimmed.is_empty()
        || trimmed == "127.0.0.1"
        || trimmed == "::1"
        || trimmed == "localhost"
        || trimmed.starts_with("127.")
}

fn resolve_process_name(meta: &WsConnectionMetadata) -> String {
    let trimmed = meta.process.trim();
    if !trimmed.is_empty() {
        return trimmed.to_owned();
    }
    let path_trimmed = meta.process_path.trim();
    if !path_trimmed.is_empty()
        && let Some(file_name) = Path::new(path_trimmed)
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|s| !s.trim().is_empty())
    {
        return file_name.trim().to_owned();
    }
    if meta.conn_type.eq_ignore_ascii_case("inner") {
        return "内核内部".to_owned();
    }
    if !is_loopback_ip(&meta.source_ip) {
        return "局域网/WSL".to_owned();
    }
    "未知进程".to_owned()
}

fn resolve_node_name(chains: &[String]) -> String {
    chains
        .first()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("DIRECT")
        .to_owned()
}

fn parse_node_reset_days_header<R: std::io::BufRead>(reader: R) -> HashMap<String, u32> {
    for line in reader.lines().take(HEADER_SCAN_MAX_LINES).map_while(Result::ok) {
        let trimmed = line.trim_start_matches('\u{feff}').trim();
        let Some(rest) = trimmed
            .strip_prefix(NODE_RESET_DAYS_COMMENT_PREFIX)
            .or_else(|| {
                let lower = trimmed.to_ascii_lowercase();
                if lower.starts_with(NODE_RESET_DAYS_COMMENT_PREFIX) {
                    Some(&trimmed[NODE_RESET_DAYS_COMMENT_PREFIX.len()..])
                } else {
                    None
                }
            })
        else {
            continue;
        };

        if let Ok(parsed) = serde_json::from_str::<HashMap<String, u32>>(rest.trim()) {
            return parsed
                .into_iter()
                .filter_map(|(name, day)| {
                    let key = name.trim();
                    if key.is_empty() || day == 0 {
                        return None;
                    }
                    Some((key.to_owned(), day.min(28)))
                })
                .collect();
        }
    }
    HashMap::new()
}

fn read_subscription_reset_days(profile_path: Option<&Path>) -> HashMap<String, u32> {
    let Some(path) = profile_path else {
        return HashMap::new();
    };
    let Ok(file) = fs::File::open(path) else {
        return HashMap::new();
    };
    parse_node_reset_days_header(BufReader::new(file))
}

#[derive(Default)]
struct NodeTopology {
    dialer_proxy: HashMap<String, String>,
    group_now: HashMap<String, String>,
    group_names: HashSet<String>,
}

impl NodeTopology {
    fn resolve(&self, raw_node: &str) -> String {
        let mut current = raw_node;
        let mut visited: HashSet<&str> = HashSet::new();

        for _ in 0..MAX_NODE_RESOLVE_HOPS {
            if !visited.insert(current) {
                break;
            }
            if let Some(next) = self.dialer_proxy.get(current) {
                current = next.as_str();
                continue;
            }
            if let Some(next) = self.group_now.get(current) {
                current = next.as_str();
                continue;
            }
            break;
        }

        // If the chain terminates at a proxy group with no single `now` (e.g. load-balance),
        // keep the original chained node name instead of attributing traffic to a group name.
        if current != raw_node && self.group_names.contains(current) {
            return raw_node.to_owned();
        }

        current.to_owned()
    }

    fn unresolved_chained_groups(&self) -> Vec<ChainedNodeDto> {
        let mut result = Vec::new();
        for node_name in self.dialer_proxy.keys() {
            let mut current = node_name.as_str();
            let mut visited: HashSet<&str> = HashSet::new();
            for _ in 0..MAX_NODE_RESOLVE_HOPS {
                if !visited.insert(current) {
                    break;
                }
                if let Some(next) = self.dialer_proxy.get(current) {
                    current = next.as_str();
                    continue;
                }
                if let Some(next) = self.group_now.get(current) {
                    current = next.as_str();
                    continue;
                }
                break;
            }
            if current != node_name.as_str() && self.group_names.contains(current) {
                result.push(ChainedNodeDto {
                    node_name: node_name.clone(),
                    via_group: current.to_owned(),
                });
            }
        }
        result
    }
}

#[derive(Deserialize)]
struct ProfileProxiesDoc {
    #[serde(default)]
    proxies: Vec<ProfileProxyDialer>,
}

#[derive(Deserialize)]
struct ProfileProxyDialer {
    #[serde(default)]
    name: String,
    #[serde(rename = "dialer-proxy", default)]
    dialer_proxy: String,
}

fn parse_dialer_proxy_map(yaml_content: &str) -> HashMap<String, String> {
    let Ok(doc) = serde_yaml_ng::from_str::<ProfileProxiesDoc>(yaml_content) else {
        return HashMap::new();
    };
    doc.proxies
        .into_iter()
        .filter_map(|item| {
            let name = item.name.trim();
            let dialer = item.dialer_proxy.trim();
            if name.is_empty() || dialer.is_empty() {
                return None;
            }
            Some((name.to_owned(), dialer.to_owned()))
        })
        .collect()
}

async fn resolve_current_profile_path() -> Option<PathBuf> {
    let profiles = crate::config::Config::profiles().await.data_arc();
    profiles
        .current
        .as_ref()
        .and_then(|current| {
            profiles
                .items
                .as_ref()?
                .iter()
                .find(|item| item.uid.as_ref() == Some(current))
        })
        .and_then(|item| item.file.as_deref())
        .and_then(|file| dirs::app_profiles_dir().ok().map(|dir| dir.join(file)))
}

async fn load_node_topology() -> NodeTopology {
    let dialer_proxy = match resolve_current_profile_path().await {
        Some(path) => fs::read_to_string(&path)
            .map_or_else(|_| HashMap::new(), |content| parse_dialer_proxy_map(&content)),
        None => HashMap::new(),
    };

    let (group_now, group_names) = match handle::Handle::mihomo().get_proxies().await {
        Ok(proxies) => {
            let mut now_map = HashMap::new();
            let mut groups = HashSet::new();
            for (name, proxy) in proxies.proxies {
                if proxy.all.as_ref().is_some_and(|all| !all.is_empty()) {
                    groups.insert(name.clone());
                }
                if let Some(now) = proxy.now.map(|n| n.trim().to_owned()).filter(|n| !n.is_empty()) {
                    now_map.insert(name, now);
                }
            }
            (now_map, groups)
        }
        Err(_) => (HashMap::new(), HashSet::new()),
    };

    NodeTopology {
        dialer_proxy,
        group_now,
        group_names,
    }
}

fn load_from_disk(path: &Path) -> Result<StoreState> {
    if !path.exists() {
        return Ok(StoreState::default());
    }
    let content = fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    let persisted: PersistedStatsFile =
        serde_json::from_str(&content).with_context(|| format!("parse {}", path.display()))?;

    let mut state = StoreState {
        buckets: HashMap::with_capacity(persisted.samples.len()),
        cycle_rules: persisted.cycle_rules,
        dirty: false,
    };

    for item in persisted.samples {
        let key = BucketKey {
            hour_ts: item.h,
            node_name: item.n,
            process_name: item.p,
        };
        let entry = state.buckets.entry(key).or_default();
        entry.upload = entry.upload.saturating_add(item.u);
        entry.download = entry.download.saturating_add(item.d);
        if entry.process_path.is_empty() && !item.pp.is_empty() {
            entry.process_path = item.pp;
        }
    }

    Ok(state)
}

fn write_atomic(path: &Path, persisted: &PersistedStatsFile) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp_path = path.with_extension("json.tmp");
    let json = serde_json::to_vec(persisted)?;
    fs::write(&tmp_path, json)?;
    fs::rename(&tmp_path, path)?;
    Ok(())
}

impl TrafficStatsManager {
    fn record_snapshot(
        &self,
        items: &[WsConnectionItem],
        prev_conns: &mut HashMap<String, (u64, u64)>,
        topology: &NodeTopology,
        ts_ms: i64,
    ) {
        let hour_ts = align_to_hour(ts_ms);
        let mut seen_ids = HashSet::with_capacity(items.len());
        let mut deltas: Vec<(BucketKey, u64, u64, String)> = Vec::new();

        for item in items {
            seen_ids.insert(item.id.clone());
            let (prev_up, prev_down) = prev_conns.get(&item.id).copied().unwrap_or((0, 0));
            let delta_up = item.upload.saturating_sub(prev_up);
            let delta_down = item.download.saturating_sub(prev_down);
            prev_conns.insert(item.id.clone(), (item.upload, item.download));

            if delta_up == 0 && delta_down == 0 {
                continue;
            }

            let raw_node = resolve_node_name(&item.chains);
            let key = BucketKey {
                hour_ts,
                node_name: topology.resolve(&raw_node),
                process_name: resolve_process_name(&item.metadata),
            };
            deltas.push((key, delta_up, delta_down, item.metadata.process_path.clone()));
        }

        // Remove closed connections so tracking map stays bounded
        prev_conns.retain(|id, _| seen_ids.contains(id));

        if deltas.is_empty() {
            return;
        }

        let mut state = self.state.write();
        for (key, delta_up, delta_down, process_path) in deltas {
            let entry = state.buckets.entry(key).or_default();
            entry.upload = entry.upload.saturating_add(delta_up);
            entry.download = entry.download.saturating_add(delta_down);
            if entry.process_path.is_empty() && !process_path.is_empty() {
                entry.process_path = process_path;
            }
        }
        state.dirty = true;
    }

    fn flush_if_dirty(&self) {
        let Some(path) = self.file_path.as_deref() else {
            return;
        };

        let cutoff = align_to_hour(now_ms()) - RETENTION_DAYS * 24 * HOUR_MS;
        let payload = {
            let mut state = self.state.write();
            if !state.dirty {
                return;
            }
            state.buckets.retain(|k, _| k.hour_ts >= cutoff);

            let samples = state
                .buckets
                .iter()
                .map(|(k, v)| PersistedSample {
                    h: k.hour_ts,
                    n: k.node_name.clone(),
                    p: k.process_name.clone(),
                    pp: v.process_path.clone(),
                    u: v.upload,
                    d: v.download,
                })
                .collect();

            let persisted = PersistedStatsFile {
                version: 1,
                samples,
                cycle_rules: state.cycle_rules.clone(),
            };
            state.dirty = false;
            persisted
        };

        if let Err(err) = write_atomic(path, &payload) {
            logging!(warn, Type::System, "写入本地流量统计文件失败: {err:#}");
            self.state.write().dirty = true;
        }
    }

    fn snapshot_with_defaults(
        &self,
        subscription_defaults: HashMap<String, u32>,
        chained_nodes: Vec<ChainedNodeDto>,
    ) -> TrafficStatsSnapshot {
        let state = self.state.read();
        let samples = state
            .buckets
            .iter()
            .map(|(k, v)| TrafficSampleDto {
                hour_ts: k.hour_ts as f64,
                node_name: k.node_name.clone(),
                process_name: k.process_name.clone(),
                process_path: v.process_path.clone(),
                upload: v.upload as f64,
                download: v.download as f64,
            })
            .collect();

        let mut merged_rules = subscription_defaults;
        for (node_name, &day) in &state.cycle_rules {
            merged_rules.insert(node_name.clone(), day);
        }
        drop(state);

        let cycle_rules = merged_rules
            .into_iter()
            .map(|(node_name, day)| NodeCycleRuleDto {
                node_name,
                reset_day: Some(day),
            })
            .collect();

        TrafficStatsSnapshot {
            samples,
            cycle_rules,
            chained_nodes,
        }
    }

    fn save_cycle_rule(&self, node_name: String, reset_day: Option<u32>) -> Result<()> {
        let trimmed = node_name.trim();
        if trimmed.is_empty() {
            anyhow::bail!("node_name cannot be empty");
        }
        if let Some(day) = reset_day
            && !(1..=28).contains(&day)
        {
            anyhow::bail!("reset_day must be within 1..=28");
        }

        {
            let mut state = self.state.write();
            match reset_day {
                Some(day) => {
                    state.cycle_rules.insert(trimmed.to_owned(), day);
                }
                None => {
                    state.cycle_rules.remove(trimmed);
                }
            }
            state.dirty = true;
        }
        self.flush_if_dirty();
        Ok(())
    }

    fn clear_records(&self, clear_cycle_rules: bool) {
        {
            let mut state = self.state.write();
            state.buckets.clear();
            if clear_cycle_rules {
                state.cycle_rules.clear();
            }
            state.dirty = true;
        }
        self.flush_if_dirty();
    }
}

pub fn start() {
    let mgr = manager();
    if mgr.started.swap(true, Ordering::AcqRel) {
        return;
    }

    AsyncHandler::spawn(|| async {
        run_collector_loop().await;
    });
}

pub fn flush_on_exit() {
    if let Some(mgr) = MANAGER.get() {
        mgr.flush_if_dirty();
    }
}

pub async fn get_snapshot() -> TrafficStatsSnapshot {
    let profile_path = resolve_current_profile_path().await;
    let defaults = read_subscription_reset_days(profile_path.as_deref());
    let topology = load_node_topology().await;
    let chained_nodes = topology.unresolved_chained_groups();
    manager().snapshot_with_defaults(defaults, chained_nodes)
}

pub fn save_node_cycle_rule(node_name: String, reset_day: Option<u32>) -> Result<()> {
    manager().save_cycle_rule(node_name, reset_day)
}

pub fn clear_records(clear_cycle_rules: bool) {
    manager().clear_records(clear_cycle_rules);
}

async fn connect_connections_ws() -> Result<(WsConnectionId, mpsc::Receiver<Vec<WsConnectionItem>>)> {
    let (tx, rx) = mpsc::channel::<Vec<WsConnectionItem>>(WS_BUFFER_SIZE);
    let conn_id = handle::Handle::mihomo()
        .ws_connections({
            let tx = tx.clone();
            move |message| {
                if let Ok(payload) = serde_json::from_slice::<ConnectionsWsPayload>(&message)
                    && let Some(items) = payload.connections
                {
                    let _ = tx.try_send(items);
                }
            }
        })
        .await?;
    drop(tx);
    Ok((conn_id, rx))
}

async fn run_collector_loop() {
    let mgr = manager();
    let mut prev_conns: HashMap<String, (u64, u64)> = HashMap::new();
    let mut topology = load_node_topology().await;
    let mut flush_tick = tokio::time::interval(FLUSH_INTERVAL);
    flush_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    flush_tick.tick().await;

    let mut topology_tick = tokio::time::interval(TOPOLOGY_REFRESH_INTERVAL);
    topology_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    topology_tick.tick().await;

    while !handle::Handle::global().is_exiting() {
        let (conn_id, mut rx) = match connect_connections_ws().await {
            Ok(pair) => pair,
            Err(err) => {
                logging!(debug, Type::System, "流量统计连接 Mihomo 失败，稍后重试: {err}");
                tokio::time::sleep(RECONNECT_DELAY).await;
                continue;
            }
        };

        topology = load_node_topology().await;
        let stale = tokio::time::sleep(STALE_TIMEOUT);
        tokio::pin!(stale);

        loop {
            if handle::Handle::global().is_exiting() {
                break;
            }

            tokio::select! {
                maybe_items = rx.recv() => {
                    match maybe_items {
                        Some(items) => {
                            stale.as_mut().reset(tokio::time::Instant::now() + STALE_TIMEOUT);
                            mgr.record_snapshot(&items, &mut prev_conns, &topology, now_ms());
                        }
                        None => break,
                    }
                }
                _ = topology_tick.tick() => {
                    topology = load_node_topology().await;
                }
                _ = flush_tick.tick() => {
                    mgr.flush_if_dirty();
                }
                _ = &mut stale => {
                    logging!(debug, Type::System, "流量统计连接流超时，准备重连");
                    break;
                }
            }
        }

        if let Err(err) = handle::Handle::mihomo().disconnect(conn_id, Some(1000)).await {
            logging!(debug, Type::System, "断开流量统计 WebSocket 失败: {err}");
        }
        if handle::Handle::global().is_exiting() {
            break;
        }
        tokio::time::sleep(RECONNECT_DELAY).await;
    }

    mgr.flush_if_dirty();
}

#[cfg(test)]
mod tests {
    use super::{
        NodeTopology, StoreState, TrafficStatsManager, WsConnectionItem, WsConnectionMetadata, load_from_disk, now_ms,
        parse_dialer_proxy_map,
    };
    use parking_lot::RwLock;
    use std::collections::HashMap;
    use std::fs;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn accumulates_deltas_without_double_counting() {
        let mgr = TrafficStatsManager {
            state: RwLock::new(StoreState::default()),
            file_path: None,
            started: AtomicBool::new(false),
        };
        let mut prev = HashMap::new();
        let topology = NodeTopology::default();
        let ts = 1_766_300_123_000;

        let snap1 = vec![WsConnectionItem {
            id: "c1".into(),
            upload: 100,
            download: 500,
            chains: vec!["HK-01".into(), "Proxy".into()],
            metadata: WsConnectionMetadata {
                process: "chrome.exe".into(),
                process_path: "C:\\chrome.exe".into(),
                ..WsConnectionMetadata::default()
            },
        }];
        mgr.record_snapshot(&snap1, &mut prev, &topology, ts);

        let snap2 = vec![WsConnectionItem {
            id: "c1".into(),
            upload: 140,
            download: 800,
            chains: vec!["HK-01".into(), "Proxy".into()],
            metadata: WsConnectionMetadata {
                process: "chrome.exe".into(),
                process_path: "C:\\chrome.exe".into(),
                ..WsConnectionMetadata::default()
            },
        }];
        mgr.record_snapshot(&snap2, &mut prev, &topology, ts + 1000);

        let view = mgr.snapshot_with_defaults(HashMap::new(), Vec::new());
        assert_eq!(view.samples.len(), 1);
        assert_eq!(view.samples[0].node_name, "HK-01");
        assert_eq!(view.samples[0].process_name, "chrome.exe");
        assert_eq!(view.samples[0].upload as u64, 140);
        assert_eq!(view.samples[0].download as u64, 800);

        // Clearing records should not double-count already-transferred bytes on next tick
        mgr.clear_records(false);
        assert!(mgr.snapshot_with_defaults(HashMap::new(), Vec::new()).samples.is_empty());

        let snap3 = vec![WsConnectionItem {
            id: "c1".into(),
            upload: 200,
            download: 900,
            chains: vec!["HK-01".into(), "Proxy".into()],
            metadata: WsConnectionMetadata {
                process: "chrome.exe".into(),
                process_path: "C:\\chrome.exe".into(),
                ..WsConnectionMetadata::default()
            },
        }];
        mgr.record_snapshot(&snap3, &mut prev, &topology, ts + 2000);

        let view_after = mgr.snapshot_with_defaults(HashMap::new(), Vec::new());
        assert_eq!(view_after.samples.len(), 1);
        assert_eq!(view_after.samples[0].upload as u64, 60);
        assert_eq!(view_after.samples[0].download as u64, 100);
    }

    #[test]
    fn persists_and_reloads_atomically() {
        let dir = std::env::temp_dir().join(format!("clash-verge-traffic-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("traffic_stats.json");

        let mgr = TrafficStatsManager {
            state: RwLock::new(StoreState::default()),
            file_path: Some(path.clone()),
            started: AtomicBool::new(false),
        };
        let mut prev = HashMap::new();
        let topology = NodeTopology::default();
        mgr.record_snapshot(
            &[WsConnectionItem {
                id: "c1".into(),
                upload: 50,
                download: 200,
                chains: vec!["JP-02".into()],
                metadata: WsConnectionMetadata {
                    process: "Cursor.exe".into(),
                    process_path: String::new(),
                    ..WsConnectionMetadata::default()
                },
            }],
            &mut prev,
            &topology,
            now_ms(),
        );
        mgr.save_cycle_rule("JP-02".into(), Some(15)).unwrap();

        let reloaded = load_from_disk(&path).unwrap();
        assert_eq!(reloaded.buckets.len(), 1);
        assert_eq!(reloaded.cycle_rules.get("JP-02").copied(), Some(15));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_subscription_reset_days_and_respects_manual_override() {
        let yaml = "# x-node-reset-days: {\"JP-Reality-dzc\":15,\"US-Reality\":31}\nport: 7890\n";
        let parsed = super::parse_node_reset_days_header(yaml.as_bytes());
        assert_eq!(parsed.get("JP-Reality-dzc").copied(), Some(15));
        assert_eq!(parsed.get("US-Reality").copied(), Some(28));

        let mgr = TrafficStatsManager {
            state: RwLock::new(StoreState::default()),
            file_path: None,
            started: AtomicBool::new(false),
        };
        mgr.save_cycle_rule("JP-Reality-dzc".into(), Some(5)).unwrap();

        let snap = mgr.snapshot_with_defaults(parsed, Vec::new());
        let map: HashMap<String, Option<u32>> = snap
            .cycle_rules
            .into_iter()
            .map(|r| (r.node_name, r.reset_day))
            .collect();
        assert_eq!(map.get("JP-Reality-dzc").copied().flatten(), Some(5));
        assert_eq!(map.get("US-Reality").copied().flatten(), Some(28));
    }

    #[test]
    fn resolves_chained_dialer_proxy_and_group_now_with_cycle_guard() {
        let yaml = "\
proxies:
  - name: cliproxy
    type: socks5
    dialer-proxy: JP-Group
  - name: lb-chain
    type: socks5
    dialer-proxy: LB-Group
  - name: JP-Cloudflare
    type: vless
  - name: loop-a
    type: socks5
    dialer-proxy: loop-b
  - name: loop-b
    type: socks5
    dialer-proxy: loop-a
";
        let dialer_proxy = parse_dialer_proxy_map(yaml);
        let mut group_now = HashMap::new();
        group_now.insert("JP-Group".to_owned(), "JP-Cloudflare".to_owned());
        let mut group_names = std::collections::HashSet::new();
        group_names.insert("JP-Group".to_owned());
        group_names.insert("LB-Group".to_owned());

        let topology = NodeTopology {
            dialer_proxy,
            group_now,
            group_names,
        };
        assert_eq!(topology.resolve("cliproxy"), "JP-Cloudflare");
        assert_eq!(topology.resolve("lb-chain"), "lb-chain");
        assert_eq!(topology.resolve("JP-Cloudflare"), "JP-Cloudflare");
        let unresolved = topology.unresolved_chained_groups();
        assert_eq!(unresolved.len(), 1);
        assert_eq!(unresolved[0].node_name, "lb-chain");
        assert_eq!(unresolved[0].via_group, "LB-Group");
        // Cycle guard should terminate cleanly without infinite loop
        let resolved_loop = topology.resolve("loop-a");
        assert!(resolved_loop == "loop-a" || resolved_loop == "loop-b");
    }
}
