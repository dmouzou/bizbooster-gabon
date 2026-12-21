import React, { useEffect, useRef, useState } from 'react';

const FALLBACK_SVG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 250' width='400' height='250'%3E%3Crect width='100%25' height='100%25' fill='%23DCE3EA'/%3E%3Cpath d='M180 110l20 25 15-18 25 33h-80z' fill='%2394A3B8'/%3E%3Ccircle cx='185' cy='95' r='8' fill='%2394A3B8'/%3E%3C/svg%3E";

export interface ResponsiveImageProps {
  src?: string;
  thumbUrl?: string;
  mediumUrl?: string;
  dominantColor?: string;
  alt: string;
  className?: string;
  aspectRatio?: string;
  isPriority?: boolean;
  size?: 'thumb' | 'medium' | 'full';
  objectFit?: 'cover' | 'contain';
  onClick?: (e: React.MouseEvent) => void;
}

export const ResponsiveImage: React.FC<ResponsiveImageProps> = ({
  src,
  thumbUrl,
  mediumUrl,
  dominantColor = '#DCE3EA',
  alt,
  className = '',
  aspectRatio = '16/10',
  isPriority = false,
  size = 'thumb',
  objectFit = 'contain',
  onClick,
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prevChainKeyRef = useRef<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [fallbackLevel, setFallbackLevel] = useState<number>(0);

  // Resolution selection: honor navigator.connection.saveData (Low data mode: thumbUrl everywhere)
  const isSaveData = typeof navigator !== 'undefined' && Boolean((navigator as any).connection?.saveData);

  // Chaîne de repli progressive : miniature/moyenne -> originale (src) -> SVG par défaut
  const candidates: string[] = [];
  const pushUnique = (url?: string) => {
    if (url && !candidates.includes(url)) candidates.push(url);
  };
  if (isSaveData && thumbUrl) {
    pushUnique(thumbUrl);
    pushUnique(mediumUrl);
    pushUnique(src);
  } else if (size === 'thumb') {
    pushUnique(thumbUrl);
    pushUnique(src);
    pushUnique(mediumUrl);
  } else if (size === 'medium') {
    pushUnique(mediumUrl);
    pushUnique(src);
    pushUnique(thumbUrl);
  } else {
    pushUnique(src);
    pushUnique(mediumUrl);
    pushUnique(thumbUrl);
  }
  pushUnique(FALLBACK_SVG);

  const chainKey = candidates.join('|');
  const activeIndex = Math.min(fallbackLevel, candidates.length - 1);
  const targetSrc = candidates[activeIndex] || FALLBACK_SVG;

  useEffect(() => {
    const chainChanged = prevChainKeyRef.current !== null && prevChainKeyRef.current !== chainKey;
    prevChainKeyRef.current = chainKey;

    if (chainChanged) {
      setFallbackLevel(0);
    }

    const el = imgRef.current;
    if (el && el.complete) {
      if (el.naturalWidth > 0) {
        setIsLoaded(true);
      } else if (activeIndex < candidates.length - 1) {
        setFallbackLevel((prev) => Math.min(prev + 1, candidates.length - 1));
      } else {
        setIsLoaded(true);
      }
      return;
    }

    if (chainChanged) {
      setIsLoaded(false);
    }
  }, [chainKey, activeIndex, candidates.length]);

  const resolvedSrc = targetSrc;

  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{
        aspectRatio,
        backgroundColor: dominantColor,
      }}
      onClick={onClick}
    >
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        className={`w-full h-full ${objectFit === 'cover' ? 'object-cover' : 'object-contain'} transition-opacity duration-300 ${
          isLoaded ? 'opacity-100' : 'opacity-0'
        }`}
        loading={isPriority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={isPriority ? 'high' : 'auto'}
        onLoad={() => setIsLoaded(true)}
        onError={() => {
          if (activeIndex < candidates.length - 1) {
            setFallbackLevel((prev) => Math.min(prev + 1, candidates.length - 1));
          } else {
            setIsLoaded(true);
          }
        }}
      />
    </div>
  );
};

