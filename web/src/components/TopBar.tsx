import type { RefObject } from 'react';

type Props = {
  activeView: 'galaxy' | 'vault';
  inSubset: boolean;
  libraryOpen: boolean;
  searchOpen: boolean;
  searchBtnRef: RefObject<HTMLButtonElement | null>;
  libraryBtnRef: RefObject<HTMLButtonElement | null>;
  onLogoClick: () => void;
  onGalaxyClick: () => void;
  onVaultClick: () => void;
  onLibraryClick: () => void;
  onSearchClick: () => void;
};

export function TopBar({
  activeView,
  inSubset,
  libraryOpen,
  searchOpen,
  searchBtnRef,
  libraryBtnRef,
  onLogoClick,
  onGalaxyClick,
  onVaultClick,
  onLibraryClick,
  onSearchClick,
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
          <span className="btn-label-hide-sm">Underrated </span>Vault
        </button>
        <button
          ref={libraryBtnRef}
          className="glass-btn"
          type="button"
          aria-expanded={libraryOpen}
          onClick={onLibraryClick}
        >
          <span className="btn-label-hide-sm">My </span>Library
        </button>
        <button
          ref={searchBtnRef}
          className="glass-btn"
          type="button"
          aria-label="Search movies and series"
          aria-expanded={searchOpen}
          onClick={onSearchClick}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <span className="btn-label-hide-sm">Search</span>
        </button>
      </nav>
    </header>
  );
}
