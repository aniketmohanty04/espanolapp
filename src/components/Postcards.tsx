import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';

const cities = [
  { name: 'Sevilla', greeting: '¡Hola!', image: '/game-art/postcard-sevilla.webp' },
  { name: 'Barcelona', greeting: '¡Vamos!', image: '/game-art/postcard-barcelona.webp' },
  { name: 'Madrid', greeting: '¡Buenas!', image: '/game-art/postcard-madrid.webp' },
];

export function Postcards({ spanish = false, start = 0 }: { spanish?: boolean; start?: number }) {
  const [index, setIndex] = useState(start);
  const [shown, setShown] = useState(start);
  const [loaded, setLoaded] = useState<number[]>([]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const select = (next: number) => {
    setIndex(next);
    if (loaded.includes(next)) setShown(next);
  };
  const move = (step: number) => select((index + step + cities.length) % cities.length);
  const city = cities[shown];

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
      {/* Keep the current art visible until a requested slide loads. Reuse it on later visits. */}
      {cities.map((item, i) => (i === index || i === shown || loaded.includes(i)) && (
        <img key={item.name} className={i === shown ? 'shown' : ''} src={item.image}
          alt="" draggable={false} fetchPriority={i === index ? 'high' : 'low'}
          onLoad={() => {
            setLoaded(previous => previous.includes(i) ? previous : [...previous, i]);
            if (i === index) setShown(i);
          }}
          onError={() => { if (i === index) setIndex(shown); }} />
      ))}
      <div className="postcard-strip">
        <span className="postcard-caption" lang="es" translate="no" aria-live="polite" aria-atomic="true">
          <MapPin size={19} aria-hidden="true" />
          <span className="sr-only">{city.greeting} </span>{city.name}, España
        </span>
        <div className="postcard-dots">
          {cities.map((item, i) => (
            <button key={item.name} type="button" aria-label={item.name} aria-pressed={i === shown}
              onClick={() => select(i)} />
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
