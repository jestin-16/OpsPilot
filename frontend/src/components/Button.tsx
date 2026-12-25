import React, { useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import './SpecularButton.css';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  isLoading?: boolean;
  fullWidth?: boolean;
  specular?: boolean;
  children: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  isLoading = false,
  fullWidth = false,
  specular = true,
  children,
  className = '',
  disabled,
  onPointerMove,
  onPointerLeave,
  ...props
}) => {
  const enableSpecular = specular && variant !== 'ghost';

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (enableSpecular && !disabled && !isLoading) {
        const rect = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty('--sb-mx', `${event.clientX - rect.left}px`);
        event.currentTarget.style.setProperty('--sb-my', `${event.clientY - rect.top}px`);
      }
      onPointerMove?.(event);
    },
    [enableSpecular, disabled, isLoading, onPointerMove]
  );

  const handlePointerLeave = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (enableSpecular) {
        event.currentTarget.style.removeProperty('--sb-mx');
        event.currentTarget.style.removeProperty('--sb-my');
      }
      onPointerLeave?.(event);
    },
    [enableSpecular, onPointerLeave]
  );

  const baseStyles =
    'op-button inline-flex items-center justify-center gap-2 font-medium rounded-full text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-op-sage focus-visible:ring-offset-2 focus-visible:ring-offset-op-bg disabled:opacity-50 disabled:cursor-not-allowed py-2.5 px-4 cursor-pointer';

  const variants = {
    primary:
      'bg-op-accent text-op-accent-fg font-semibold hover:bg-op-accent-hover active:bg-op-accent-active border border-transparent shadow-none',
    secondary:
      'bg-op-surface text-op-fg border border-op-border hover:bg-op-raised hover:border-op-accent/50 active:bg-op-surface',
    ghost:
      'bg-transparent text-op-muted hover:text-op-fg hover:bg-op-raised border border-transparent',
  };

  const specularClass = enableSpecular
    ? variant === 'primary'
      ? 'op-specular op-specular-primary'
      : 'op-specular'
    : '';

  const widthStyle = fullWidth ? 'w-full' : '';

  return (
    <button
      className={`${baseStyles} ${variants[variant]} ${specularClass} ${widthStyle} ${className}`}
      disabled={disabled || isLoading}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      {...props}
    >
      {isLoading ? (
        <span className="flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-current" />
          <span>Processing...</span>
        </span>
      ) : (
        children
      )}
    </button>
  );
};
