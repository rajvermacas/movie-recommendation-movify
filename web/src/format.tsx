import type { ReactNode } from 'react';
import type { RatingScore, TasteEntry } from './types';

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function scoreMax(scale: RatingScore['scale']): number {
  switch (scale) {
    case '/10':
      return 10;
    case '%':
      return 100;
    case '/100':
      return 100;
    case '/5':
      return 5;
  }
}

export function scoreCaption(score: RatingScore): string | null {
  if (score.source === 'rt') return 'of critics liked it';
  if (score.source === 'rt_audience') return 'of audience liked it';
  return null;
}

export function scoreAria(score: RatingScore): string {
  if (score.source === 'rt') return `${score.value} percent of critics liked it`;
  if (score.source === 'rt_audience') return `${score.value} percent of audience liked it`;
  return `${score.label} ${score.display}`;
}

export function plainMemory(entry: TasteEntry): string {
  const v = entry.value;
  switch (entry.kind) {
    case 'avoid':
    case 'dislike':
      return `no ${v}`;
    case 'seen':
      return `seen ${v}`;
    case 'loved':
      return `loved ${v}`;
    case 'not_for_me':
      return `not for me: ${v}`;
    case 'language':
      return v.toLowerCase() === 'subtitles' ? 'subtitles are fine' : v;
    case 'person':
      return v;
    case 'like':
      return v;
    case 'mood':
      return v;
  }
}

export function plainMemorySentence(entry: TasteEntry): string {
  switch (entry.kind) {
    case 'seen':
      return `You've seen ${entry.value}`;
    case 'loved':
      return `You loved ${entry.value}`;
    case 'not_for_me':
      return `${entry.value} is not for you`;
    case 'avoid':
      return `Always avoid ${entry.value}`;
    case 'dislike':
      return `You dislike ${entry.value}`;
    case 'like':
      return `You like ${entry.value}`;
    case 'language':
      return entry.value.toLowerCase() === 'subtitles'
        ? "You don't mind subtitles"
        : `Language: ${entry.value}`;
    case 'person':
      return `Interested in ${entry.value}`;
    case 'mood':
      return `Mood: ${entry.value}`;
  }
}

/**
 * Safely renders **bold** and *italic* spans as React <strong> / <em> elements without innerHTML.
 */
export function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      nodes.push(<strong key={`b-${key++}`}>{match[1]}</strong>);
    } else if (match[2] !== undefined) {
      nodes.push(<em key={`i-${key++}`}>{match[2]}</em>);
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function renderBoldText(text: string): ReactNode[] {
  return renderInlineMarkdown(text);
}
