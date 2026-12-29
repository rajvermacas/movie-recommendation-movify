type Props = {
  activeView: 'galaxy' | 'vault';
  inSubset: boolean;
  onLogoClick: () => void;
  onGalaxyClick: () => void;
  onVaultClick: () => void;
};

export function TopBar({
  activeView,
  inSubset,
  onLogoClick,
  onGalaxyClick,
  onVaultClick,
}: Props) {
  return (
    <header className="topbar">
      <button
        className="logo"
        type="button"
        aria-label="Movify, return to galaxy"
        onClick={onLogoClick}
      >
        Movify
        <span className="dot" aria-hidden="true" />
      </button>
      <nav className="view-switch" aria-label="Views">
        <button
          className="glass-btn"
          type="button"
          aria-pressed={activeView === 'galaxy' && !inSubset}
          onClick={onGalaxyClick}
        >
          Galaxy
        </button>
        <button
          className="glass-btn"
          type="button"
          aria-pressed={activeView === 'vault' && !inSubset}
          onClick={onVaultClick}
        >
          Underrated vault
        </button>
      </nav>
    </header>
  );
}
