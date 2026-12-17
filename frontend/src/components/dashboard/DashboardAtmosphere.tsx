import React, { useEffect, useRef } from 'react';

interface Point {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  phase: number;
}

export const DashboardAtmosphere: React.FC<{ className?: string }> = ({ className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mouseRef = useRef<{ x: number; y: number; active: boolean }>({ x: -1000, y: -1000, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    let animationFrameId = 0;
    let width = Math.max(canvas.parentElement?.clientWidth || 800, 1);
    let height = Math.max(canvas.parentElement?.clientHeight || 240, 1);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const configureSize = (nextWidth: number, nextHeight: number) => {
      width = Math.max(nextWidth, 1);
      height = Math.max(nextHeight, 1);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    configureSize(width, height);

    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const points: Point[] = [];
    const count = Math.min(Math.floor((width * height) / 9000), 45);

    for (let i = 0; i < count; i++) {
      points.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        radius: Math.random() * 1.4 + 0.9,
        baseAlpha: Math.random() * 0.18 + 0.1,
        phase: Math.random() * Math.PI * 2,
      });
    }

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.contentRect) {
              configureSize(entry.contentRect.width, entry.contentRect.height);
              if (reducedMotion) {
                drawFrame(false);
              }
            }
          }
        })
      : null;

    if (resizeObserver && canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement);
    }

    const handleMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      mouseRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        active: true,
      };
    };

    const handleMouseLeave = () => {
      mouseRef.current.active = false;
    };

    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mouseleave', handleMouseLeave);

    let time = 0;
    const maxDistSq = 120 * 120;

    const drawFrame = (advance: boolean) => {
      if (advance) {
        time += 0.015;
      }
      ctx.clearRect(0, 0, width, height);

      // Subtle ambient glowing sweep or radar filament
      const sweepX = (Math.sin(time * 0.3) * 0.5 + 0.5) * width;
      const gradient = ctx.createRadialGradient(sweepX, height * 0.5, 10, sweepX, height * 0.5, width * 0.45);
      gradient.addColorStop(0, 'rgba(82, 108, 87, 0.045)');
      gradient.addColorStop(1, 'rgba(82, 108, 87, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);

      // Connect points with delicate filaments
      for (let i = 0; i < points.length; i++) {
        const p1 = points[i];
        if (advance) {
          p1.x += p1.vx;
          p1.y += p1.vy;

          if (p1.x < -10) p1.x = width + 10;
          else if (p1.x > width + 10) p1.x = -10;
          if (p1.y < -10) p1.y = height + 10;
          else if (p1.y > height + 10) p1.y = -10;

          // Subtle repulsion from mouse
          if (mouseRef.current.active) {
            const dx = p1.x - mouseRef.current.x;
            const dy = p1.y - mouseRef.current.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 100 && dist > 0) {
              const force = ((100 - dist) / 100) * 0.8;
              p1.x += (dx / dist) * force;
              p1.y += (dy / dist) * force;
            }
          }
        }

        const pulse = Math.sin(time * 2 + p1.phase) * 0.2 + 0.8;
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, p1.radius * pulse, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(82, 108, 87, ${p1.baseAlpha * pulse})`;
        ctx.fill();

        for (let j = i + 1; j < points.length; j++) {
          const p2 = points[j];
          const dx = p1.x - p2.x;
          const dy = p1.y - p2.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < maxDistSq) {
            const alpha = (1 - Math.sqrt(distSq) / 120) * 0.085;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.strokeStyle = `rgba(82, 108, 87, ${alpha})`;
            ctx.lineWidth = 0.75;
            ctx.stroke();
          }
        }
      }
    };

    const scheduleNext = () => {
      if (reducedMotion || document.hidden) {
        animationFrameId = 0;
        return;
      }
      drawFrame(true);
      animationFrameId = requestAnimationFrame(scheduleNext);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (animationFrameId) {
          cancelAnimationFrame(animationFrameId);
          animationFrameId = 0;
        }
      } else if (!reducedMotion && !animationFrameId) {
        animationFrameId = requestAnimationFrame(scheduleNext);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    drawFrame(!reducedMotion);
    if (!reducedMotion && !document.hidden) {
      animationFrameId = requestAnimationFrame(scheduleNext);
    }

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-auto absolute inset-0 h-full w-full opacity-70 transition-opacity duration-700 ${className}`}
      aria-hidden="true"
    />
  );
};
