import { useEffect, useMemo, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { CityLayout, CityPlacement } from '@net-os/layout';
import { nodeId, type City } from '@net-os/protocol';
import { blockColor, floorColor } from './colors.ts';
import type { SelectionTarget } from './navigation.ts';

interface CityMeshProps {
  city: City;
  placement: CityPlacement;
  layout: CityLayout;
  recentIds: Set<string>;
  selected: SelectionTarget | null;
  hovered: SelectionTarget | null;
  onHover: (target: SelectionTarget | null) => void;
  onSelect: (target: SelectionTarget) => void;
  onEnter: (target: SelectionTarget) => void;
  onFocusCity: (placement: CityPlacement) => void;
}

const BLOCK_STEP = 0.25;
const FLOOR_GAP = 0.08;
const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();

export function CityMesh({
  city,
  placement,
  layout,
  recentIds,
  selected,
  hovered,
  onHover,
  onSelect,
  onEnter,
  onFocusCity,
}: CityMeshProps) {
  const blocksRef = useRef<THREE.InstancedMesh>(null);
  const floorsRef = useRef<THREE.InstancedMesh>(null);
  const sitesRef = useRef<THREE.InstancedMesh>(null);

  const sites = useMemo(
    () => layout.houses.filter((h) => h.kind === 'empty' || h.kind === 'unloaded'),
    [layout.houses],
  );

  // Populate block instances
  useEffect(() => {
    const mesh = blocksRef.current;
    if (!mesh) return;
    layout.blocks.forEach((b, i) => {
      dummy.position.set(b.rect.x + b.rect.w / 2, b.y - BLOCK_STEP / 2, b.rect.z + b.rect.d / 2);
      dummy.scale.set(b.rect.w, BLOCK_STEP, b.rect.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      tmpColor.set(blockColor(b.depth));
      mesh.setColorAt(i, tmpColor);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [layout.blocks]);

  // Populate floor instances
  useEffect(() => {
    const mesh = floorsRef.current;
    if (!mesh) return;
    layout.floors.forEach((f, i) => {
      const fh = Math.max(0.1, f.height - FLOOR_GAP);
      dummy.position.set(f.rect.x + f.rect.w / 2, f.y + fh / 2, f.rect.z + f.rect.d / 2);
      dummy.scale.set(f.rect.w, fh, f.rect.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      tmpColor.set(floorColor(f));
      if (recentIds.has(nodeId(city.hostId, f.path))) {
        tmpColor.set('#ffffff');
      } else if (!city.online) {
        tmpColor.multiplyScalar(0.55);
      }
      mesh.setColorAt(i, tmpColor);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [layout.floors, city.online, city.hostId, recentIds]);

  // Populate empty / unloaded lot pads
  useEffect(() => {
    const mesh = sitesRef.current;
    if (!mesh) return;
    sites.forEach((h, i) => {
      const hHeight = h.kind === 'unloaded' ? 0.6 : 0.12;
      dummy.position.set(h.rect.x + h.rect.w / 2, h.y + hHeight / 2, h.rect.z + h.rect.d / 2);
      dummy.scale.set(h.rect.w, hHeight, h.rect.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      tmpColor.set(h.kind === 'unloaded' ? '#f59e0b' : '#334155');
      mesh.setColorAt(i, tmpColor);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [sites]);

  const highlightBox = useMemo(() => {
    const target =
      selected?.hostId === city.hostId
        ? selected
        : hovered?.hostId === city.hostId
          ? hovered
          : null;
    if (!target) return null;
    if (target.kind === 'floor') {
      const f = target.floor;
      const fh = Math.max(0.1, f.height - FLOOR_GAP);
      return {
        x: f.rect.x + f.rect.w / 2,
        y: f.y + fh / 2,
        z: f.rect.z + f.rect.d / 2,
        w: f.rect.w + 0.15,
        h: fh + 0.12,
        d: f.rect.d + 0.15,
      };
    }
    if (target.kind === 'house') {
      const h = target.house;
      const hh = h.kind === 'unloaded' ? 0.6 : Math.max(0.15, h.height);
      return {
        x: h.rect.x + h.rect.w / 2,
        y: h.y + hh / 2,
        z: h.rect.z + h.rect.d / 2,
        w: h.rect.w + 0.2,
        h: hh + 0.15,
        d: h.rect.d + 0.2,
      };
    }
    const b = target.block;
    return {
      x: b.rect.x + b.rect.w / 2,
      y: b.y - BLOCK_STEP / 2,
      z: b.rect.z + b.rect.d / 2,
      w: b.rect.w + 0.2,
      h: BLOCK_STEP + 0.1,
      d: b.rect.d + 0.2,
    };
  }, [selected, hovered, city.hostId]);

  const handleFloorPointer = (
    e: ThreeEvent<PointerEvent | MouseEvent>,
    mode: 'hover' | 'select' | 'enter',
  ) => {
    e.stopPropagation();
    if (e.instanceId === undefined) return;
    const floor = layout.floors[e.instanceId];
    if (!floor) return;
    const target: SelectionTarget = {
      kind: 'floor',
      hostId: city.hostId,
      cityName: city.name,
      floor,
    };
    if (mode === 'enter') onEnter(target);
    else if (mode === 'select') onSelect(target);
    else onHover(target);
  };

  const handleSitePointer = (
    e: ThreeEvent<PointerEvent | MouseEvent>,
    mode: 'hover' | 'select' | 'enter',
  ) => {
    e.stopPropagation();
    if (e.instanceId === undefined) return;
    const house = sites[e.instanceId];
    if (!house) return;
    const target: SelectionTarget = {
      kind: 'house',
      hostId: city.hostId,
      cityName: city.name,
      house,
    };
    if (mode === 'enter') onEnter(target);
    else if (mode === 'select') onSelect(target);
    else onHover(target);
  };

  const handleBlockPointer = (
    e: ThreeEvent<PointerEvent | MouseEvent>,
    mode: 'hover' | 'select' | 'enter',
  ) => {
    e.stopPropagation();
    if (e.instanceId === undefined) return;
    const block = layout.blocks[e.instanceId];
    if (!block) return;
    const target: SelectionTarget = {
      kind: 'block',
      hostId: city.hostId,
      cityName: city.name,
      block,
    };
    if (mode === 'enter') onEnter(target);
    else if (mode === 'select') onSelect(target);
    else onHover(target);
  };

  const citySize = Math.max(layout.size, 10);

  return (
    <group position={[placement.x, 0, placement.z]}>
      {/* City base slab */}
      <mesh
        position={[citySize / 2, -0.25, citySize / 2]}
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          onFocusCity(placement);
        }}
      >
        <boxGeometry args={[citySize + 2, 0.4, citySize + 2]} />
        <meshStandardMaterial
          color={city.online ? '#0f172a' : '#18181b'}
          roughness={0.9}
          metalness={0.1}
        />
      </mesh>

      {/* City name badge */}
      <Html position={[citySize / 2, -0.2, -2.5]} center distanceFactor={80}>
        <button
          type="button"
          className={`city-badge ${city.online ? 'online' : 'offline'}`}
          onClick={() => onFocusCity(placement)}
        >
          <span className="dot" />
          {city.name}
          <span className="count">{city.nodeCount}</span>
        </button>
      </Html>

      {/* Directory blocks */}
      {layout.blocks.length > 0 && (
        <instancedMesh
          ref={blocksRef}
          args={[undefined, undefined, layout.blocks.length]}
          onPointerMove={(e) => handleBlockPointer(e, 'hover')}
          onPointerOut={() => onHover(null)}
          onClick={(e) => handleBlockPointer(e, 'select')}
          onDoubleClick={(e) => handleBlockPointer(e, 'enter')}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial roughness={0.85} metalness={0.08} />
        </instancedMesh>
      )}

      {/* File floors */}
      {layout.floors.length > 0 && (
        <instancedMesh
          ref={floorsRef}
          args={[undefined, undefined, layout.floors.length]}
          castShadow
          receiveShadow
          onPointerMove={(e) => handleFloorPointer(e, 'hover')}
          onPointerOut={() => onHover(null)}
          onClick={(e) => handleFloorPointer(e, 'select')}
          onDoubleClick={(e) => handleFloorPointer(e, 'enter')}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial roughness={0.45} metalness={0.15} />
        </instancedMesh>
      )}

      {/* Empty & unloaded lots */}
      {sites.length > 0 && (
        <instancedMesh
          ref={sitesRef}
          args={[undefined, undefined, sites.length]}
          onPointerMove={(e) => handleSitePointer(e, 'hover')}
          onPointerOut={() => onHover(null)}
          onClick={(e) => handleSitePointer(e, 'select')}
          onDoubleClick={(e) => handleSitePointer(e, 'enter')}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial roughness={0.7} metalness={0.1} />
        </instancedMesh>
      )}

      {/* Hover / Selection wireframe */}
      {highlightBox && (
        <mesh position={[highlightBox.x, highlightBox.y, highlightBox.z]}>
          <boxGeometry args={[highlightBox.w, highlightBox.h, highlightBox.d]} />
          <meshBasicMaterial color="#ffffff" wireframe transparent opacity={0.9} />
        </mesh>
      )}
    </group>
  );
}
