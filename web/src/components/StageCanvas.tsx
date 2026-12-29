import { useEffect, useRef, useState } from 'react';
import type { StageTitle, TitleReactionState } from '../types';
import { MovifyScene, hasWebGL } from '../scene/movifyScene';
import type { SceneViewMode, VaultBadgePos } from '../scene/movifyScene';

type Props = {
  mode: SceneViewMode;
  titles: StageTitle[];
  selectedKey: string | null;
  highlightKey: string | null;
  chatOpen: boolean;
  reactions: Record<string, TitleReactionState>;
  subsetFocusToken: number;
  pulseToken: number;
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
  });
  callbacksRef.current = {
    onSelectTitle,
    onPrefetchTitle,
    onBackgroundClick,
    onWebGLUnavailable,
    getScrollContainer,
  };

  const latestStateRef = useRef({
    mode,
    titles,
    selectedKey,
    highlightKey,
    chatOpen,
    reactions,
    subsetFocusToken,
  });
  latestStateRef.current = {
    mode,
    titles,
    selectedKey,
    highlightKey,
    chatOpen,
    reactions,
    subsetFocusToken,
  };

  const [badges, setBadges] = useState<VaultBadgePos[]>([]);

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
      });
    } catch {
      callbacksRef.current.onWebGLUnavailable();
      return;
    }
    sceneRef.current = scene;
    scene.setState(latestStateRef.current);

    return () => {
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
    });
  }, [mode, titles, selectedKey, highlightKey, chatOpen, reactions, subsetFocusToken]);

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
