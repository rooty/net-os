import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { layoutCity, layoutWorld, type CityPlacement } from '@net-os/layout';
import { FLOOR_CATEGORIES, formatBytes, formatTime } from './colors.ts';
import {
  buildBreadcrumbs,
  cityCameraGoal,
  findTargetInLayout,
  searchNodes,
  targetCameraGoal,
  worldCameraGoal,
  type CameraGoal,
  type CityRenderItem,
  type SearchHit,
  type SelectionTarget,
} from './navigation.ts';
import { Scene } from './Scene.tsx';
import type { VisualTheme } from './CityMesh.tsx';
import { defaultClientToken, defaultHubWsUrl, useHub } from './useHub.ts';

export function App() {
  const [wsUrl, setWsUrl] = useState(defaultHubWsUrl);
  const [token, setToken] = useState(defaultClientToken);
  const [connOpen, setConnOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(wsUrl);
  const [draftToken, setDraftToken] = useState(token);
  const { status, error, cities, nodesByHost, recentIds, expand, reconnect } = useHub(
    wsUrl,
    token || undefined,
  );
  const [selected, setSelected] = useState<SelectionTarget | null>(null);
  const [hovered, setHovered] = useState<SelectionTarget | null>(null);
  const [cameraGoal, setCameraGoal] = useState<CameraGoal | null>(null);
  const [focusedCityId, setFocusedCityId] = useState<string | null>(null);
  const [theme, setTheme] = useState<VisualTheme>('night');

  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeHitIdx, setActiveHitIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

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

  const placementByHost = useMemo(
    () => new Map(items.map((item) => [item.city.hostId, item])),
    [items],
  );

  const flyToTarget = useCallback(
    (target: SelectionTarget) => {
      const item = placementByHost.get(target.hostId);
      if (!item) return;
      setFocusedCityId(target.hostId);
      setSelected(target);
      setCameraGoal((prev) => targetCameraGoal(item.placement, target, (prev?.id ?? 0) + 1));
    },
    [placementByHost],
  );

  const focusCity = useCallback((placement: CityPlacement) => {
    setFocusedCityId(placement.id);
    setSelected(null);
    setCameraGoal((prev) => cityCameraGoal(placement, (prev?.id ?? 0) + 1));
  }, []);

  const focusWorld = useCallback(() => {
    setFocusedCityId(null);
    setSelected(null);
    setCameraGoal((prev) => worldCameraGoal(items, (prev?.id ?? 0) + 1));
  }, [items]);

  const handleEnter = useCallback(
    (target: SelectionTarget) => {
      flyToTarget(target);
      if (target.kind === 'block') {
        expand(target.hostId, target.block.path, 2);
      } else if (target.kind === 'house' && target.house.kind === 'unloaded') {
        expand(target.hostId, target.house.path, 2);
      }
    },
    [flyToTarget, expand],
  );

  const searchHits = useMemo(
    () => searchNodes(items, nodesByHost, query, 20),
    [items, nodesByHost, query],
  );

  const pickSearchHit = useCallback(
    (hit: SearchHit) => {
      setSearchOpen(false);
      setQuery('');
      if (hit.target) {
        flyToTarget(hit.target);
      } else {
        focusCity(hit.placement);
      }
    },
    [flyToTarget, focusCity],
  );

  // Global keyboard shortcuts: `/` or `Cmd/Ctrl+K` focuses search, `Escape` closes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isCmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
      const isSlash =
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA';
      if (isCmdK || isSlash) {
        e.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const active = selected ?? hovered;
  const activePath = active
    ? active.kind === 'floor'
      ? active.floor.path
      : active.kind === 'house'
        ? active.house.path
        : active.block.path
    : null;

  const activeNode = useMemo(() => {
    if (!active || !activePath) return undefined;
    return nodesByHost.get(active.hostId)?.get(activePath);
  }, [active, activePath, nodesByHost]);

  const breadcrumbCity = useMemo(() => {
    const id = selected?.hostId ?? focusedCityId;
    return id ? placementByHost.get(id) : undefined;
  }, [selected, focusedCityId, placementByHost]);

  const breadcrumbs = useMemo(() => {
    if (!breadcrumbCity) return [];
    const path =
      selected?.hostId === breadcrumbCity.city.hostId
        ? selected.kind === 'floor'
          ? selected.floor.path
          : selected.kind === 'house'
            ? selected.house.path
            : selected.block.path
        : null;
    return path ? buildBreadcrumbs(breadcrumbCity.city.roots, path) : [];
  }, [breadcrumbCity, selected]);

  const jumpToCrumb = useCallback(
    (path: string) => {
      if (!breadcrumbCity) return;
      const target = findTargetInLayout(
        breadcrumbCity.city.hostId,
        breadcrumbCity.city.name,
        breadcrumbCity.layout,
        path,
      );
      if (target) flyToTarget(target);
      else focusCity(breadcrumbCity.placement);
    },
    [breadcrumbCity, flyToTarget, focusCity],
  );

  const totalNodes = useMemo(() => cities.reduce((sum, c) => sum + c.nodeCount, 0), [cities]);

  return (
    <div className="app-shell">
      <div className="canvas-wrap">
        <Scene
          items={items}
          cameraGoal={cameraGoal}
          theme={theme}
          recentIds={recentIds}
          selected={selected}
          hovered={hovered}
          onHover={setHovered}
          onSelect={setSelected}
          onEnter={handleEnter}
          onFocusCity={focusCity}
        />
      </div>

      {/* Top status bar + search */}
      <header className="hud-top">
        <div className="brand">
          <span className="brand-title">net-os</span>
          <span className={`status-pill ${status}`}>{status}</span>
        </div>

        <div className="search-wrap">
          <input
            ref={searchInputRef}
            type="text"
            className="search-input"
            placeholder="Search files & dirs… ( / or ⌘K )"
            value={query}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
              setActiveHitIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveHitIdx((i) => Math.min(searchHits.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveHitIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && searchHits[activeHitIdx]) {
                e.preventDefault();
                pickSearchHit(searchHits[activeHitIdx]!);
              }
            }}
          />
          {searchOpen && query.trim() && (
            <div className="search-results">
              {searchHits.length === 0 ? (
                <div className="search-empty">No matching nodes</div>
              ) : (
                searchHits.map((hit, i) => (
                  <button
                    key={`${hit.hostId}:${hit.node.path}`}
                    type="button"
                    className={`search-hit ${i === activeHitIdx ? 'active' : ''}`}
                    onClick={() => pickSearchHit(hit)}
                  >
                    <span className="hit-name">{hit.node.name}</span>
                    <span className="hit-city">{hit.cityName}</span>
                    <span className="hit-path mono">{hit.node.path}</span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        <div className="hud-stats">
          <span>{cities.length} cities</span>
          <span>{totalNodes.toLocaleString()} nodes</span>
          <button type="button" className="btn" onClick={focusWorld}>
            World View
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setTheme((t) => (t === 'night' ? 'blueprint' : 'night'))}
          >
            {theme === 'night' ? 'Night' : 'Blueprint'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setDraftUrl(wsUrl);
              setDraftToken(token);
              setConnOpen((o) => !o);
            }}
          >
            Hub
          </button>
          {status === 'disconnected' && (
            <button type="button" className="btn accent" onClick={reconnect}>
              Reconnect
            </button>
          )}
        </div>
      </header>

      {connOpen && (
        <form
          className="conn-popover"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = draftUrl.trim() || defaultHubWsUrl();
            window.localStorage.setItem('net-os.hubUrl', clean);
            window.localStorage.setItem('net-os.clientToken', draftToken);
            setWsUrl(clean);
            setToken(draftToken);
            setConnOpen(false);
          }}
        >
          <div className="panel-title">Hub Connection</div>
          <label className="conn-label">
            WebSocket URL
            <input
              type="text"
              className="search-input"
              value={draftUrl}
              onChange={(e) => setDraftUrl(e.target.value)}
              placeholder="wss://hub.example.com/client"
            />
          </label>
          <label className="conn-label">
            Client Token (optional)
            <input
              type="password"
              className="search-input"
              value={draftToken}
              onChange={(e) => setDraftToken(e.target.value)}
              placeholder="NET_OS_CLIENT_TOKEN"
            />
          </label>
          <div className="conn-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                window.localStorage.removeItem('net-os.hubUrl');
                window.localStorage.removeItem('net-os.clientToken');
                setConnOpen(false);
              }}
            >
              Reset
            </button>
            <button type="submit" className="btn accent">
              Connect
            </button>
          </div>
        </form>
      )}

      {/* Breadcrumbs bar */}
      {breadcrumbCity && (
        <nav className="hud-breadcrumbs" aria-label="Breadcrumb">
          <button type="button" className="crumb" onClick={focusWorld}>
            World
          </button>
          <span className="crumb-sep">/</span>
          <button
            type="button"
            className="crumb"
            onClick={() => focusCity(breadcrumbCity.placement)}
          >
            {breadcrumbCity.city.name}
          </button>
          {breadcrumbs.map((c) => (
            <span key={c.path} className="crumb-group">
              <span className="crumb-sep">/</span>
              <button type="button" className="crumb" onClick={() => jumpToCrumb(c.path)}>
                {c.label}
              </button>
            </span>
          ))}
        </nav>
      )}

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
            {items.map(({ city, layout, placement }) => (
              <li key={city.hostId}>
                <button
                  type="button"
                  className={`city-item ${focusedCityId === city.hostId ? 'active' : ''}`}
                  onClick={() => focusCity(placement)}
                >
                  <div className="city-item-head">
                    <span className={`dot ${city.online ? 'online' : 'offline'}`} />
                    <span className="city-name">{city.name}</span>
                    <span className="city-nodes">{city.nodeCount}</span>
                  </div>
                  <div className="city-roots">{city.roots.join(', ')}</div>
                  <div className="city-counts">
                    {layout.blocks.length} blocks · {layout.houses.length} houses ·{' '}
                    {layout.floors.length} floors
                  </div>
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
            <div className="inspector-actions">
              <button type="button" className="btn" onClick={() => flyToTarget(active)}>
                Focus
              </button>
              {selected && (
                <button type="button" className="btn-close" onClick={() => setSelected(null)}>
                  ×
                </button>
              )}
            </div>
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

      {hovered && (
        <div className="hover-bar mono">
          <span className="hover-city">{hovered.cityName}</span>
          <span>
            {hovered.kind === 'floor'
              ? `${hovered.floor.path} (${formatBytes(hovered.floor.size)})`
              : hovered.kind === 'house'
                ? hovered.house.path
                : hovered.block.path}
          </span>
        </div>
      )}
    </div>
  );
}
