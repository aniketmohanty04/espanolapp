import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';

const cities = [
  { name: 'Sevilla', greeting: '¡Hola!', image: '/game-art/postcard-sevilla' },
  { name: 'Barcelona', greeting: '¡Vamos!', image: '/game-art/postcard-barcelona' },
  { name: 'Madrid', greeting: '¡Buenas!', image: '/game-art/postcard-madrid' },
];

export function Postcards({ spanish = false, start = 0 }: { spanish?: boolean; start?: number }) {
  const [index, setIndex] = useState(start);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const move = (step: number) => setIndex(i => (i + step + cities.length) % cities.length);
  const city = cities[index];

  return (
    <section
      className="postcards"
      aria-label={spanish ? 'Postales de España' : 'Postcards from Spain'}
      aria-roledescription={spanish ? 'carrusel' : 'carousel'}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') move(-1);
        if (event.key === 'ArrowRight') move(1);
      }}
      onTouchStart={({ touches }) => {
        touch.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
      }}
      onTouchEnd={({ changedTouches }) => {
        if (!touch.current) return;
        const dx = changedTouches[0].clientX - touch.current.x;
        const dy = changedTouches[0].clientY - touch.current.y;
        if (Math.abs(dx) > Math.max(45, Math.abs(dy))) move(dx < 0 ? 1 : -1);
        touch.current = null;
      }}
    >
      <img className="shown" src={city.image + '-800.webp'}
        srcSet={`${city.image}-512.webp 512w, ${city.image}-800.webp 800w`}
        sizes="(max-width: 840px) 92vw, (max-width: 1300px) 46vw, 600px"
        width={800} height={642} alt="" draggable={false} fetchPriority="high" />
      <div className="postcard-strip">
        <span className="postcard-caption" lang="es" translate="no" aria-live="polite" aria-atomic="true">
          <MapPin size={19} aria-hidden="true" />
          <span className="sr-only">{city.greeting} </span>{city.name}, España
        </span>
        <div className="postcard-dots">
          {cities.map((item, i) => (
            <button key={item.name} type="button" aria-label={item.name} aria-pressed={i === index}
              onClick={() => setIndex(i)} />
          ))}
        </div>
        <div className="postcard-arrows">
          <button type="button" aria-label={spanish ? 'Postal anterior' : 'Previous postcard'} onClick={() => move(-1)}>
            <ArrowLeft size={19} />
          </button>
          <button type="button" aria-label={spanish ? 'Siguiente postal' : 'Next postcard'} onClick={() => move(1)}>
            <ArrowRight size={19} />
          </button>
        </div>
      </div>
    </section>
  );
}
