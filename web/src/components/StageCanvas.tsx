import { useEffect, useRef, useState } from 'react';
import type { StageTitle, TitleReactionState } from '../types';
import { MovifyScene, hasWebGL } from '../scene/movifyScene';
import type { SceneViewMode, VaultBadgePos } from '../scene/movifyScene';
import type { SpinChargeUiState } from '../scene/types';

export type StageSceneApi = {
  resetSpinCharge: () => void;
};

type Props = {
  mode: SceneViewMode;
  titles: StageTitle[];
  selectedKey: string | null;
  highlightKey: string | null;
  chatOpen: boolean;
  reactions: Record<string, TitleReactionState>;
  subsetFocusToken: number;
  pulseToken: number;
  waveSwapToken?: number;
  setChangeToken?: number;
  setChangeKind?: 'reaction' | 'home';
  reactionKey?: string | null;
  isSpinEnabled?: () => boolean;
  onSpinPrefetch?: (view: 'galaxy' | 'vault') => void;
  onSpinTrigger?: (view: 'galaxy' | 'vault') => void;
  onSceneApi?: (api: StageSceneApi | null) => void;
  onSelectTitle: (item: StageTitle) => void;
  onPrefetchTitle?: (item: StageTitle) => void;
  onBackgroundClick: () => void;
  onWebGLUnavailable: () => void;
  getScrollContainer: () => HTMLElement | null;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
};

export function StageCanvas({
  mode,
  titles,
  selectedKey,
  highlightKey,
  chatOpen,
  reactions,
  subsetFocusToken,
  pulseToken,
  waveSwapToken = 0,
  setChangeToken = 0,
  setChangeKind,
  reactionKey = null,
  isSpinEnabled,
  onSpinPrefetch,
  onSpinTrigger,
  onSceneApi,
  onSelectTitle,
  onPrefetchTitle,
  onBackgroundClick,
  onWebGLUnavailable,
  getScrollContainer,
  canvasRef,
}: Props) {
  const sceneRef = useRef<MovifyScene | null>(null);
  const callbacksRef = useRef({
    onSelectTitle,
    onPrefetchTitle,
    onBackgroundClick,
    onWebGLUnavailable,
    getScrollContainer,
    isSpinEnabled,
    onSpinPrefetch,
    onSpinTrigger,
    onSceneApi,
  });
  callbacksRef.current = {
    onSelectTitle,
    onPrefetchTitle,
    onBackgroundClick,
    onWebGLUnavailable,
    getScrollContainer,
    isSpinEnabled,
    onSpinPrefetch,
    onSpinTrigger,
    onSceneApi,
  };

  const latestStateRef = useRef({
    mode,
    titles,
    selectedKey,
    highlightKey,
    chatOpen,
    reactions,
    subsetFocusToken,
    waveSwapToken,
    setChangeToken,
    setChangeKind,
    reactionKey,
  });
  latestStateRef.current = {
    mode,
    titles,
    selectedKey,
    highlightKey,
    chatOpen,
    reactions,
    subsetFocusToken,
    waveSwapToken,
    setChangeToken,
    setChangeKind,
    reactionKey,
  };

  const [badges, setBadges] = useState<VaultBadgePos[]>([]);
  const [spinUi, setSpinUi] = useState<SpinChargeUiState | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!hasWebGL()) {
      callbacksRef.current.onWebGLUnavailable();
      return;
    }

    let scene: MovifyScene;
    try {
      scene = new MovifyScene(canvas, {
        onSelectTitle: (item) => callbacksRef.current.onSelectTitle(item),
        onHoverTitle: (item) => callbacksRef.current.onPrefetchTitle?.(item),
        onBackgroundClick: () => callbacksRef.current.onBackgroundClick(),
        onVaultBadges: (next) => setBadges(next),
        getScrollContainer: () => callbacksRef.current.getScrollContainer(),
        isSpinEnabled: () => callbacksRef.current.isSpinEnabled?.() ?? true,
        onSpinPrefetch: (view) => callbacksRef.current.onSpinPrefetch?.(view),
        onSpinTrigger: (view) => callbacksRef.current.onSpinTrigger?.(view),
        onSpinChargeUi: (state) => setSpinUi(state.visible ? state : null),
      });
    } catch {
      callbacksRef.current.onWebGLUnavailable();
      return;
    }
    sceneRef.current = scene;
    callbacksRef.current.onSceneApi?.({ resetSpinCharge: () => scene.resetSpinCharge() });
    scene.setState(latestStateRef.current);

    return () => {
      callbacksRef.current.onSceneApi?.(null);
      scene.dispose();
      sceneRef.current = null;
    };
  }, [canvasRef]);

  useEffect(() => {
    sceneRef.current?.setState({
      mode,
      titles,
      selectedKey,
      highlightKey,
      chatOpen,
      reactions,
      subsetFocusToken,
      waveSwapToken,
      setChangeToken,
      setChangeKind,
      reactionKey,
    });
  }, [mode, titles, selectedKey, highlightKey, chatOpen, reactions, subsetFocusToken, waveSwapToken, setChangeToken, setChangeKind, reactionKey]);

  useEffect(() => {
    if (pulseToken > 0) {
      sceneRef.current?.pulse();
    }
  }, [pulseToken]);

  return (
    <>
      <canvas
        ref={canvasRef}
        id="stage"
        tabIndex={-1}
        aria-label="Interactive 3D galaxy of movie and series posters"
      />
      {spinUi?.visible && (
        <div
          className="spin-ring-label"
          aria-hidden="true"
          style={{
            left: spinUi.x,
            top: spinUi.y + spinUi.radiusPx + 14,
          }}
        >
          Keep spinning for new picks
        </div>
      )}
      {mode === 'vault' && !selectedKey && badges.length > 0 && (
        <div className="badge-layer" aria-hidden="true">
          {badges.map((b) =>
            b.visible ? (
              <div
                key={b.key}
                className="crime-badge"
                style={{
                  opacity: b.opacity,
                  transform: `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0) translateX(-50%)`,
                }}
              >
                <em>Crime level: </em>
                <span>{b.ignored}% ignored</span>
              </div>
            ) : null,
          )}
        </div>
      )}
    </>
  );
}
