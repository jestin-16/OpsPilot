import { OpsPilotMark } from './OpsPilotLogo';
import '../styles/hero-aurora.css';

/** OpsPilot orb surrounded by an animated aurora field. */
export function HeroAurora() {
  return (
    <figure className="op-hero-aurora" data-motion data-motion-order="1" aria-label="Glowing OpsPilot mark surrounded by aurora rings">
      <div className="op-aurora-scene" aria-hidden="true">
        <div className="op-aurora-haze op-aurora-haze-one" />
        <div className="op-aurora-haze op-aurora-haze-two" />
        <div className="op-aurora-ribbon op-aurora-ribbon-one" />
        <div className="op-aurora-ribbon op-aurora-ribbon-two" />
        <div className="op-aurora-ring op-aurora-ring-one" />
        <div className="op-aurora-ring op-aurora-ring-two" />
        <div className="op-aurora-ring op-aurora-ring-three" />
        <div className="op-aurora-orb-halo" />
        <div className="op-aurora-orb">
          <div className="op-aurora-orb-shine" />
          <OpsPilotMark size={74} color="#f2f5e9" />
          <span className="op-aurora-orb-point" />
        </div>
        <span className="op-aurora-star op-aurora-star-one" />
        <span className="op-aurora-star op-aurora-star-two" />
        <span className="op-aurora-star op-aurora-star-three" />
      </div>
      <figcaption>
        <span><i /> ONE CONTROL PLANE</span>
        <span>CODE <b>·</b> RUNTIME <b>·</b> SIGNALS</span>
      </figcaption>
    </figure>
  );
}
