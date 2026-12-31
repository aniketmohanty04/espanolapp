import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';

const cities = [
  { name: 'Sevilla', greeting: '¡Hola!', image: '/game-art/postcard-sevilla.webp' },
  { name: 'Barcelona', greeting: '¡Vamos!', image: '/game-art/postcard-barcelona.webp' },
  { name: 'Madrid', greeting: '¡Buenas!', image: '/game-art/postcard-madrid.webp' },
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
      {cities.map((item, i) => (
        <img key={item.name} className={i === index ? 'shown' : ''} src={item.image}
          alt="" draggable={false} fetchPriority={i === start ? 'high' : 'low'} />
      ))}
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
