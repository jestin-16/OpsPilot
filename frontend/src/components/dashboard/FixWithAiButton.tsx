import React from 'react';
import { Sparkles } from 'lucide-react';

export const FixWithAiButton: React.FC<{
  onClick: (e: React.MouseEvent) => void;
  title: string;
  className?: string;
}> = ({ onClick, title, className = '' }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className={`inline-flex items-center gap-1 rounded-full border border-op-sage/30 bg-op-sage-soft/80 px-2.5 py-0.5 text-[11px] font-medium text-op-sage hover:border-op-sage/50 hover:bg-op-sage-soft transition-colors cursor-pointer shrink-0 ${className}`}
  >
    <Sparkles className="w-3 h-3 shrink-0" />
    <span>Fix with AI</span>
  </button>
);
