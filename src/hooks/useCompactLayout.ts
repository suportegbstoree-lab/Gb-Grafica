import { useEffect, useState } from 'react';

export function useCompactLayout(query = '(max-width: 767px), (max-height: 500px) and (pointer: coarse)') {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query), update = () => setCompact(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return compact;
}
