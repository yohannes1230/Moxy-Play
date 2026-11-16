import React from 'react';
import { ShieldAlert } from 'lucide-react';

export interface MockAuthBadgeProps {
  isDevMock?: boolean;
  mockUsername?: string;
}

export const MockAuthBadge: React.FC<MockAuthBadgeProps> = ({ isDevMock, mockUsername }) => {
  if (!isDevMock && import.meta.env.PROD) {
    return null;
  }

  return (
    <div
      role="alert"
      className="w-full bg-amber-500/15 border-b border-amber-500/30 px-3 py-1.5 flex items-center justify-between text-xs text-amber-300"
    >
      <div className="flex items-center gap-1.5 font-semibold tracking-wide">
        <ShieldAlert className="w-4 h-4 text-amber-400" />
        <span>LOCAL MOCK AUTH MODE</span>
      </div>
      {mockUsername && <span className="text-amber-200/80 font-mono">@{mockUsername}</span>}
    </div>
  );
};
