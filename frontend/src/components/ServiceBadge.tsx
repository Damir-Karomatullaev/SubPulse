import React from 'react';
import {
  BookOpen,
  Cloud,
  Code2,
  Dumbbell,
  Film,
  Gamepad2,
  Globe,
  HardDrive,
  Headphones,
  Layers,
  Music,
  Newspaper,
  PenTool,
  Shield,
  Sparkles,
  Tv,
  Wallet,
  Zap,
} from 'lucide-react';

interface IconGlyphProps {
  name: string;
  className?: string;
}

export const IconGlyph: React.FC<IconGlyphProps> = ({ name, className = 'w-4 h-4' }) => {
  switch (name) {
    case 'tv':
      return <Tv className={className} strokeWidth={2} />;
    case 'music':
      return <Music className={className} strokeWidth={2} />;
    case 'sparkles':
      return <Sparkles className={className} strokeWidth={2} />;
    case 'code':
      return <Code2 className={className} strokeWidth={2} />;
    case 'cloud':
      return <Cloud className={className} strokeWidth={2} />;
    case 'layers':
      return <Layers className={className} strokeWidth={2} />;
    case 'dumbbell':
      return <Dumbbell className={className} strokeWidth={2} />;
    case 'newspaper':
      return <Newspaper className={className} strokeWidth={2} />;
    case 'gamepad':
      return <Gamepad2 className={className} strokeWidth={2} />;
    case 'wallet':
      return <Wallet className={className} strokeWidth={2} />;
    case 'shield':
      return <Shield className={className} strokeWidth={2} />;
    case 'zap':
      return <Zap className={className} strokeWidth={2} />;
    case 'film':
      return <Film className={className} strokeWidth={2} />;
    case 'headphones':
      return <Headphones className={className} strokeWidth={2} />;
    case 'book':
      return <BookOpen className={className} strokeWidth={2} />;
    case 'globe':
      return <Globe className={className} strokeWidth={2} />;
    case 'pen':
      return <PenTool className={className} strokeWidth={2} />;
    case 'hard-drive':
      return <HardDrive className={className} strokeWidth={2} />;
    default:
      return <Layers className={className} strokeWidth={2} />;
  }
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(10, 132, 255, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface ServiceBadgeProps {
  icon: string;
  color: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  dimmed?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<
  NonNullable<ServiceBadgeProps['size']>,
  { box: string; glyph: string }
> = {
  xs: { box: 'w-7 h-7 rounded-[8px]', glyph: 'w-3.5 h-3.5' },
  sm: { box: 'w-9 h-9 rounded-[11px]', glyph: 'w-4 h-4' },
  md: { box: 'w-11 h-11 rounded-[13px]', glyph: 'w-5 h-5' },
  lg: { box: 'w-14 h-14 rounded-[16px]', glyph: 'w-7 h-7' },
};

export const ServiceBadge: React.FC<ServiceBadgeProps> = ({
  icon,
  color,
  size = 'md',
  dimmed = false,
  className = '',
}) => {
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#0A84FF';
  const sizeSpec = SIZE_CLASSES[size];

  return (
    <div
      aria-hidden="true"
      className={`relative shrink-0 flex items-center justify-center text-white select-none transition-transform duration-200 ${sizeSpec.box} ${
        dimmed ? 'opacity-50 grayscale-[35%]' : ''
      } ${className}`}
      style={{
        background: `linear-gradient(145deg, ${hexToRgba(safeColor, 0.95)} 0%, ${hexToRgba(
          safeColor,
          0.62
        )} 100%)`,
        boxShadow: dimmed
          ? 'inset 0 1px 0 rgba(255,255,255,0.18)'
          : `0 6px 18px -6px ${hexToRgba(safeColor, 0.72)}, inset 0 1px 0 rgba(255,255,255,0.32), inset 0 -1px 0 rgba(0,0,0,0.18)`,
        border: `1px solid ${hexToRgba(safeColor, 0.45)}`,
      }}
    >
      <IconGlyph name={icon} className={`${sizeSpec.glyph} drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]`} />
    </div>
  );
};
