import React from 'react';

export interface BoardFrameProps {
  readonly title: string;
  readonly width?: number;
  readonly height?: number;
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly statusOverlay?: React.ReactNode;
}

export const BoardFrame: React.FC<BoardFrameProps> = ({
  title,
  width = 600,
  height = 600,
  children,
  className = '',
  statusOverlay,
}) => {
  return (
    <div
      role="region"
      aria-label={title}
      className={`relative w-full max-w-[min(100vw,600px)] aspect-square mx-auto select-none touch-none ${className}`}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-full drop-shadow-md rounded-2xl overflow-hidden"
        preserveAspectRatio="xMidYMid meet"
      >
        <title>{title}</title>
        {children}
      </svg>
      {statusOverlay && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 backdrop-blur-xs rounded-2xl pointer-events-auto">
          {statusOverlay}
        </div>
      )}
    </div>
  );
};
