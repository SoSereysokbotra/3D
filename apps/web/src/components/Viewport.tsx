"use client";

import { Component, Suspense, useEffect, useRef, type ComponentRef, type ReactNode } from "react";
import { ContactShadows, Environment, Lightformer, OrbitControls, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { MathUtils, Mesh, Spherical, Vector3 } from "three";

export type CameraPreset = "reset" | "full-body" | "portrait";

type Vec3 = [number, number, number];
const VIEWS: Record<CameraPreset, { position: Vec3; target: Vec3 }> = {
  reset: { position: [1.5, 1.35, 3.8], target: [0, 0.88, 0] },
  "full-body": { position: [0, 1.0, 4.1], target: [0, 0.88, 0] },
  portrait: { position: [0.2, 1.62, 1.25], target: [0, 1.56, 0] },
};

type Props = {
  avatarUrl: string | null;
  garmentUrls: string[];
  /** Models to fetch ahead of time, so switching is instant. */
  preloadUrls: string[];
  /** A new object restarts the camera move, even for the same preset. */
  view: { preset: CameraPreset };
  onAvatarError: () => void;
};

export default function Viewport({ avatarUrl, garmentUrls, preloadUrls, view, onAvatarError }: Props) {
  useEffect(() => preloadUrls.forEach((url) => useGLTF.preload(url)), [preloadUrls]);

  return (
    <Canvas
      shadows="percentage"
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ position: VIEWS.reset.position, fov: 32, near: 0.05, far: 50 }}
      aria-label="3D avatar viewer. Drag to rotate, scroll to zoom."
      role="img"
    >
      <Lighting />
      {avatarUrl ? (
        <LoadBoundary key={avatarUrl} url={avatarUrl} fallback={<EmptyFigure />} onError={onAvatarError}>
          <Suspense fallback={<EmptyFigure />}>
            <Model url={avatarUrl} />
          </Suspense>
        </LoadBoundary>
      ) : (
        <EmptyFigure />
      )}
      {garmentUrls.map((url) => (
        <LoadBoundary key={url} url={url} fallback={null}>
          <Suspense fallback={null}>
            <Model url={url} />
          </Suspense>
        </LoadBoundary>
      ))}
      <mesh position={[0, -0.02, 0]} receiveShadow>
        <cylinderGeometry args={[0.72, 0.74, 0.04, 96]} />
        <meshStandardMaterial color="#5b5f67" roughness={0.9} />
      </mesh>
      <ContactShadows position={[0, 0.002, 0]} scale={1.4} far={0.6} blur={1.6} opacity={0.8} resolution={512} />
      <CameraRig view={view} />
    </Canvas>
  );
}

function Lighting() {
  return (
    <>
      <ambientLight intensity={0.35} />
      <directionalLight
        position={[2.5, 4, 3]}
        intensity={1.8}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-1.5}
        shadow-camera-right={1.5}
        shadow-camera-top={2}
        shadow-camera-bottom={-1.5}
      />
      {/* Softboxes drawn locally: no HDR file is downloaded. */}
      <Environment resolution={256}>
        <Lightformer position={[0, 4, 2]} scale={[5, 3, 1]} intensity={1.4} />
        <Lightformer position={[-4, 1.5, 1]} rotation-y={Math.PI / 2} scale={[3, 4, 1]} intensity={0.9} color="#dfe8ff" />
        <Lightformer position={[4, 1.5, -2]} rotation-y={-Math.PI / 2} scale={[2, 4, 1]} intensity={2.2} color="#ffd9a8" />
      </Environment>
    </>
  );
}

function Model({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  useEffect(() => {
    scene.traverse((object) => {
      if (object instanceof Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
  }, [scene]);
  return <primitive object={scene} />;
}

/** Stands in for the avatar while it loads or when its file is missing. */
function EmptyFigure() {
  const limbs: { position: Vec3; tilt?: number; size: [number, number] }[] = [
    { position: [0, 1.17, 0], size: [0.14, 0.34] },
    { position: [0.33, 1.2, 0], tilt: Math.PI / 4, size: [0.04, 0.48] },
    { position: [-0.33, 1.2, 0], tilt: -Math.PI / 4, size: [0.04, 0.48] },
    { position: [0.1, 0.46, 0], size: [0.065, 0.76] },
    { position: [-0.1, 0.46, 0], size: [0.065, 0.76] },
  ];
  const material = <meshBasicMaterial color="#8b9099" wireframe transparent opacity={0.28} />;
  return (
    <group>
      <mesh position={[0, 1.62, 0]}>
        <sphereGeometry args={[0.11, 14, 10]} />
        {material}
      </mesh>
      {limbs.map(({ position, tilt = 0, size }, i) => (
        <mesh key={i} position={position} rotation-z={tilt}>
          <capsuleGeometry args={[...size, 4, 12]} />
          {material}
        </mesh>
      ))}
    </group>
  );
}

function CameraRig({ view }: { view: Props["view"] }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const goal = useRef<{ orbit: Spherical; target: Vector3 } | null>(null);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    const target = new Vector3(...VIEWS[view.preset].target);
    const orbit = new Spherical().setFromVector3(new Vector3(...VIEWS[view.preset].position).sub(target));
    goal.current = { orbit, target };
    invalidate();
  }, [view, invalidate]);

  useFrame(({ camera }, delta) => {
    if (!goal.current || !controls.current) return;
    const { orbit, target } = goal.current;
    const jump = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // In demand mode the first delta after a pause can be long, so cap it.
    const step = jump ? 1 : 1 - Math.exp(-6 * Math.min(delta, 1 / 20));

    // Travel around the avatar, not in a straight line through it.
    const current = new Spherical().setFromVector3(camera.position.clone().sub(controls.current.target));
    const turn = MathUtils.euclideanModulo(orbit.theta - current.theta + Math.PI, Math.PI * 2) - Math.PI;
    current.theta += turn * step;
    current.phi += (orbit.phi - current.phi) * step;
    current.radius += (orbit.radius - current.radius) * step;
    controls.current.target.lerp(target, step);
    camera.position.setFromSpherical(current).add(controls.current.target);

    const settled = controls.current.target.distanceTo(target) < 0.002 && Math.abs(turn) < 0.002;
    if (settled && Math.abs(orbit.radius - current.radius) < 0.002 && Math.abs(orbit.phi - current.phi) < 0.002) goal.current = null;
    controls.current.update();
    invalidate();
  });

  return (
    <OrbitControls
      ref={controls}
      target={VIEWS.reset.target}
      onStart={() => (goal.current = null)}
      enableDamping
      dampingFactor={0.08}
      enablePan={false}
      minDistance={0.7}
      maxDistance={6}
      minPolarAngle={Math.PI * 0.12}
      maxPolarAngle={Math.PI * 0.52}
    />
  );
}

/** Keeps one broken .glb from taking the whole viewer down. */
class LoadBoundary extends Component<
  { url: string; fallback: ReactNode; onError?: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    useGLTF.clear(this.props.url); // the loader caches failures; allow a later retry
    this.props.onError?.();
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
