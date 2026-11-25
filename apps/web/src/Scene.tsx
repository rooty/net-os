import { useEffect, useRef, type ComponentRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { CityPlacement } from '@net-os/layout';
import { CityMesh, type VisualTheme } from './CityMesh.tsx';
import type { CameraGoal, CityRenderItem, SelectionTarget } from './navigation.ts';

interface SceneProps {
  items: CityRenderItem[];
  cameraGoal: CameraGoal | null;
  theme: VisualTheme;
  recentIds: Set<string>;
  selected: SelectionTarget | null;
  hovered: SelectionTarget | null;
  onHover: (target: SelectionTarget | null) => void;
  onSelect: (target: SelectionTarget | null) => void;
  onEnter: (target: SelectionTarget) => void;
  onFocusCity: (placement: CityPlacement) => void;
}

function CameraRig({ goal }: { goal: CameraGoal | null }) {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera } = useThree();
  const animatingRef = useRef(false);
  const desiredPos = useRef(new THREE.Vector3());
  const desiredTarget = useRef(new THREE.Vector3());

  useEffect(() => {
    if (!goal) return;
    desiredPos.current.set(...goal.position);
    desiredTarget.current.set(...goal.target);
    animatingRef.current = true;
  }, [goal]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls || !animatingRef.current) return;
    const alpha = 1 - Math.exp(-6 * delta);
    camera.position.lerp(desiredPos.current, alpha);
    controls.target.lerp(desiredTarget.current, alpha);
    controls.update();
    if (
      camera.position.distanceTo(desiredPos.current) < 0.25 &&
      controls.target.distanceTo(desiredTarget.current) < 0.25
    ) {
      animatingRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={Math.PI / 2 - 0.04}
      minDistance={3}
      maxDistance={1500}
      onStart={() => {
        animatingRef.current = false;
      }}
    />
  );
}

export function Scene({
  items,
  cameraGoal,
  theme,
  recentIds,
  selected,
  hovered,
  onHover,
  onSelect,
  onEnter,
  onFocusCity,
}: SceneProps) {
  const bg = theme === 'night' ? '#050811' : '#0b1528';
  const gridMain = theme === 'night' ? '#1e293b' : '#1d4ed8';
  const gridSub = theme === 'night' ? '#0f172a' : '#172554';

  return (
    <Canvas
      shadows
      camera={{ position: [45, 55, 65], fov: 48, near: 0.5, far: 4000 }}
      onPointerMissed={() => onSelect(null)}
    >
      <color attach="background" args={[bg]} />
      <fog attach="fog" args={[bg, 250, 1400]} />

      <ambientLight intensity={theme === 'night' ? 0.55 : 0.85} />
      <directionalLight
        position={[120, 180, 90]}
        intensity={theme === 'night' ? 1.2 : 1.4}
        castShadow
      />
      <directionalLight
        position={[-80, 60, -100]}
        intensity={theme === 'night' ? 0.45 : 0.35}
        color="#7dd3fc"
      />

      <gridHelper args={[2000, 100, gridMain, gridSub]} position={[0, -0.46, 0]} />

      {items.map((item) => (
        <CityMesh
          key={item.city.hostId}
          city={item.city}
          placement={item.placement}
          layout={item.layout}
          theme={theme}
          recentIds={recentIds}
          selected={selected}
          hovered={hovered}
          onHover={onHover}
          onSelect={onSelect}
          onEnter={onEnter}
          onFocusCity={onFocusCity}
        />
      ))}

      <CameraRig goal={cameraGoal} />
    </Canvas>
  );
}
