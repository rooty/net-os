import { useCallback, useMemo, useState } from 'react';
import { layoutCity, layoutWorld, type CityPlacement } from '@net-os/layout';
import { FLOOR_CATEGORIES, formatBytes, formatTime } from './colors.ts';
import { Scene, type CameraGoal, type CityRenderItem } from './Scene.tsx';
import type { SelectionTarget } from './CityMesh.tsx';
import { defaultHubWsUrl, useHub } from './useHub.ts';

function cityCameraGoal(placement: CityPlacement, id: number): CameraGoal {
  const half = placement.size / 2;
  const cx = placement.x + half;
  const cz = placement.z + half;
  const dist = Math.max(24, placement.size * 1.15);
  return {
    id,
    target: [cx, 0, cz],
    position: [cx + dist * 0.7, dist * 0.75, cz + dist * 0.85],
  };
}

function worldCameraGoal(items: CityRenderItem[], id: number): CameraGoal {
  if (items.length === 0) {
    return { id, position: [45, 55, 65], target: [0, 0, 0] };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const { placement } of items) {
    minX = Math.min(minX, placement.x);
    minZ = Math.min(minZ, placement.z);
    maxX = Math.max(maxX, placement.x + placement.size);
    maxZ = Math.max(maxZ, placement.z + placement.size);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(30, maxX - minX, maxZ - minZ);
  return {
    id,
    target: [cx, 0, cz],
    position: [cx + span * 0.55, span * 0.75, cz + span * 0.85],
  };
}

export function App() {
  const [wsUrl] = useState(defaultHubWsUrl);
  const { status, error, cities, nodesByHost, expand, reconnect } = useHub(wsUrl);
  const [selected, setSelected] = useState<SelectionTarget | null>(null);
  const [hovered, setHovered] = useState<SelectionTarget | null>(null);
  const [cameraGoal, setCameraGoal] = useState<CameraGoal | null>(null);

  const items = useMemo<CityRenderItem[]>(() => {
    const laidOut = cities.map((city) => {
      const nodeMap = nodesByHost.get(city.hostId);
      const nodes = nodeMap ? [...nodeMap.values()] : [];
      const layout = layoutCity(nodes);
      return { city, layout };
    });
    const placements = layoutWorld(
      laidOut.map((item) => ({ id: item.city.hostId, size: Math.max(item.layout.size, 10) })),
      30,
    );
    return laidOut.map((item, i) => ({ ...item, placement: placements[i]! }));
  }, [cities, nodesByHost]);

  const focusCity = useCallback((placement: CityPlacement) => {
    setCameraGoal((prev) => cityCameraGoal(placement, (prev?.id ?? 0) + 1));
  }, []);

  const focusWorld = useCallback(() => {
    setCameraGoal((prev) => worldCameraGoal(items, (prev?.id ?? 0) + 1));
  }, [items]);

  const active = selected ?? hovered;
  const activeNode = useMemo(() => {
    if (!active) return undefined;
    const hostMap = nodesByHost.get(active.hostId);
    if (!hostMap) return undefined;
    const path =
      active.kind === 'floor'
        ? active.floor.path
        : active.kind === 'house'
          ? active.house.path
          : active.block.path;
    return hostMap.get(path);
  }, [active, nodesByHost]);

  const totalNodes = useMemo(() => cities.reduce((sum, c) => sum + c.nodeCount, 0), [cities]);

  return (
    <div className="app-shell">
      <div className="canvas-wrap">
        <Scene
          items={items}
          cameraGoal={cameraGoal}
          selected={selected}
          hovered={hovered}
          onHover={setHovered}
          onSelect={setSelected}
          onFocusCity={focusCity}
        />
      </div>

      {/* Top status bar */}
      <header className="hud-top">
        <div className="brand">
          <span className="brand-title">net-os</span>
          <span className={`status-pill ${status}`}>{status}</span>
        </div>
        <div className="hud-stats">
          <span>{cities.length} cities</span>
          <span>{totalNodes.toLocaleString()} nodes</span>
          <button type="button" className="btn" onClick={focusWorld}>
            World View
          </button>
          {status === 'disconnected' && (
            <button type="button" className="btn accent" onClick={reconnect}>
              Reconnect
            </button>
          )}
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      {/* Left sidebar: cities */}
      <aside className="hud-sidebar">
        <div className="panel-title">Cities</div>
        {items.length === 0 ? (
          <div className="empty-hint">
            Waiting for agents to connect to hub...
            <br />
            <code>pnpm dev</code>
          </div>
        ) : (
          <ul className="city-list">
            {items.map(({ city, placement }) => (
              <li key={city.hostId}>
                <button type="button" className="city-item" onClick={() => focusCity(placement)}>
                  <div className="city-item-head">
                    <span className={`dot ${city.online ? 'online' : 'offline'}`} />
                    <span className="city-name">{city.name}</span>
                    <span className="city-nodes">{city.nodeCount}</span>
                  </div>
                  <div className="city-roots">{city.roots.join(', ')}</div>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="panel-title legend-title">Floors</div>
        <ul className="legend-list">
          {FLOOR_CATEGORIES.map((cat) => (
            <li key={cat.label} className="legend-item">
              <span className="swatch" style={{ backgroundColor: cat.color }} />
              <span>{cat.label}</span>
            </li>
          ))}
        </ul>
      </aside>

      {/* Right inspector panel */}
      {active && (
        <aside className="hud-inspector">
          <div className="inspector-head">
            <span className="panel-title">{active.kind}</span>
            {selected && (
              <button type="button" className="btn-close" onClick={() => setSelected(null)}>
                ×
              </button>
            )}
          </div>
          <div className="inspector-city">{active.cityName}</div>

          {active.kind === 'floor' && (
            <dl className="inspector-meta">
              <dt>Path</dt>
              <dd className="mono">{active.floor.path}</dd>
              <dt>House</dt>
              <dd className="mono">{active.floor.house}</dd>
              <dt>Floor</dt>
              <dd>
                #{active.floor.index + 1}
                {active.floor.fileCount > 1 ? ` (${active.floor.fileCount} files aggregated)` : ''}
              </dd>
              <dt>Size</dt>
              <dd>{formatBytes(active.floor.size)}</dd>
              <dt>Extension</dt>
              <dd>{active.floor.ext ?? '—'}</dd>
              {activeNode && (
                <>
                  <dt>Modified</dt>
                  <dd>{formatTime(activeNode.mtime)}</dd>
                </>
              )}
            </dl>
          )}

          {active.kind === 'house' && (
            <dl className="inspector-meta">
              <dt>Directory</dt>
              <dd className="mono">{active.house.path}</dd>
              <dt>Status</dt>
              <dd>{active.house.kind}</dd>
              {active.house.kind === 'unloaded' && (
                <>
                  <dt>Pending entries</dt>
                  <dd>{active.house.pendingCount ?? 0}</dd>
                </>
              )}
            </dl>
          )}

          {active.kind === 'block' && (
            <dl className="inspector-meta">
              <dt>Directory</dt>
              <dd className="mono">{active.block.path}</dd>
              <dt>Depth</dt>
              <dd>{active.block.depth}</dd>
              {activeNode?.childCount !== undefined && (
                <>
                  <dt>Entries</dt>
                  <dd>{activeNode.childCount}</dd>
                </>
              )}
            </dl>
          )}

          {((active.kind === 'house' && active.house.kind === 'unloaded') ||
            active.kind === 'block') && (
            <button
              type="button"
              className="btn accent full"
              onClick={() =>
                expand(
                  active.hostId,
                  active.kind === 'house' ? active.house.path : active.block.path,
                  2,
                )
              }
            >
              Expand (+2 levels)
            </button>
          )}
        </aside>
      )}
    </div>
  );
}
