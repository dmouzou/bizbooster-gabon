import React, { useState, useEffect, useRef } from 'react';
import { Search, SlidersHorizontal, X, ArrowRight, Tag, MapPin } from 'lucide-react';
import { MAIN_CATEGORY_LABELS } from '../../data/categoriesData';
import { Ad, MainCategory } from '../../types';
import { SearchSuggestionResult } from '../../utils/catalogSearchAndFilters';
import { formatAdPrice } from '../../utils/formatters';

export interface SearchRowProps {
  value: string;
  onChange: (value: string) => void;
  onOpenFilterSheet?: () => void;
  hasActiveFilters?: boolean;
  placeholder?: string;
  className?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onFocus?: () => void;
  onBlur?: () => void;
  suggestions?: SearchSuggestionResult;
  onSelectSuggestionAd?: (ad: Ad) => void;
  onSelectSuggestionCategory?: (category: MainCategory) => void;
  onSubmitSearch?: (query: string) => void;
}

export const SearchRow: React.FC<SearchRowProps> = ({
  value,
  onChange,
  onOpenFilterSheet,
  hasActiveFilters = false,
  placeholder = 'Rechercher une annonce...',
  className = '',
  inputRef,
  onFocus,
  onBlur,
  suggestions,
  onSelectSuggestionAd,
  onSelectSuggestionCategory,
  onSubmitSearch,
}) => {
  const [internalValue, setInternalValue] = useState(value);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setInternalValue(value);
  }, [value]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setInternalValue(nextVal);
    setActiveIndex(-1);
    setIsDropdownOpen(nextVal.trim().length > 0);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      onChange(nextVal);
    }, 200);
  };

  const handleClear = () => {
    setInternalValue('');
    setIsDropdownOpen(false);
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    onChange('');
  };

  const handleTriggerSearch = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    onChange(internalValue);
    setIsDropdownOpen(false);
    onSubmitSearch?.(internalValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const topAds = suggestions?.topAds || [];
    if (e.key === 'ArrowDown' && isDropdownOpen && topAds.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % topAds.length);
    } else if (e.key === 'ArrowUp' && isDropdownOpen && topAds.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? topAds.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (isDropdownOpen && activeIndex >= 0 && topAds[activeIndex]) {
        setIsDropdownOpen(false);
        setActiveIndex(-1);
        onSelectSuggestionAd?.(topAds[activeIndex]);
        return;
      }
      handleTriggerSearch();
    } else if (e.key === 'Escape') {
      setIsDropdownOpen(false);
      setActiveIndex(-1);
    }
  };

  const isSyncing = internalValue.trim() !== value.trim();
  const showSuggestions =
    isDropdownOpen && internalValue.trim().length > 0 && Boolean(suggestions);

  return (
    <div ref={containerRef} className={`relative w-full select-none ${className}`}>
      <div className="flex items-center gap-2 sm:gap-2.5 px-0 w-full">
        {/* 48 px high search input box */}
        <div className="relative flex-1 flex items-center min-w-0">
          <Search className="absolute left-3.5 w-5 h-5 text-slate-400 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            enterKeyHint="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            aria-controls={showSuggestions ? 'search-suggestions-dropdown' : undefined}
            data-top-search="true"
            value={internalValue}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              onFocus?.();
              if (internalValue.trim().length > 0) {
                setIsDropdownOpen(true);
              }
            }}
            onBlur={() => {
              onBlur?.();
            }}
            placeholder={placeholder}
            aria-label="Recherche textuelle"
            className="w-full h-12 min-h-[48px] pl-10 pr-11 bg-white border border-slate-200/90 rounded-xl text-base sm:text-sm text-slate-900 placeholder:text-slate-400 shadow-2xs focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 transition-all"
          />
          {internalValue && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Effacer la recherche"
              className="absolute right-0.5 w-11 h-11 rounded-full flex items-center justify-center cursor-pointer transition-colors"
            >
              <span className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center">
                <X className="w-4 h-4" />
              </span>
            </button>
          )}
        </div>

        {/* Bouton Recherche connecté (icône seule sur mobile pour libérer l'espace de saisie) */}
        <button
          type="button"
          onClick={handleTriggerSearch}
          aria-label="Recherche"
          id="search-row-submit-button"
          className="h-12 w-12 sm:w-auto min-h-[48px] min-w-[48px] px-0 sm:px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shrink-0 shadow-2xs transition-colors cursor-pointer select-none"
        >
          <Search className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
          <span className="hidden sm:inline">Recherche</span>
        </button>

        {/* 48x48 px Filter button */}
        {onOpenFilterSheet && (
          <button
            type="button"
            onClick={onOpenFilterSheet}
            aria-label="Ouvrir les filtres avancés"
            className={`h-12 w-12 min-h-[48px] min-w-[48px] rounded-xl border flex items-center justify-center relative transition-colors cursor-pointer shrink-0 shadow-2xs ${
              hasActiveFilters
                ? 'bg-emerald-700 text-white border-emerald-800'
                : 'bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 border-slate-200/90'
            }`}
          >
            <SlidersHorizontal className="w-5 h-5" />
            {hasActiveFilters && (
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-emerald-700" />
            )}
          </button>
        )}
      </div>

      {/* Quick Search Suggestions Dropdown */}
      {showSuggestions && suggestions && (
        <div
          id="search-suggestions-dropdown"
          className="absolute left-0 right-0 top-full mt-2 bg-white border border-slate-200 rounded-2xl shadow-xl z-40 overflow-hidden divide-y divide-slate-100"
        >
          {/* Summary + matching category shortcuts */}
          <div className="px-3.5 py-2.5 bg-slate-50/90 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              {isSyncing
                ? `Recherche pour « ${internalValue.trim()} »...`
                : suggestions.totalMatches > 0
                  ? `${suggestions.totalMatches} annonce${suggestions.totalMatches > 1 ? 's' : ''} trouvée${suggestions.totalMatches > 1 ? 's' : ''} dans toutes les rubriques`
                  : `Aucun résultat pour « ${internalValue.trim()} »`}
            </span>

            {suggestions.matchingCategories.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {suggestions.matchingCategories.map((cat) => (
                  <button
                    key={cat.category}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
                      onChange(internalValue);
                      setIsDropdownOpen(false);
                      onSelectSuggestionCategory?.(cat.category);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-[11px] font-bold text-emerald-800 cursor-pointer transition-colors"
                  >
                    <Tag className="w-3 h-3 text-emerald-600" />
                    <span>{cat.label}</span>
                    <span className="text-[10px] text-slate-500 font-semibold">({cat.count})</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Top matching ads (gardés visibles pendant les 200ms de debounce pour éviter le clignotement) */}
          {suggestions.topAds.length > 0 && (
            <div role="listbox" aria-label="Suggestions d'annonces" className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {suggestions.topAds.map((ad, idx) => {
                const priceText = formatAdPrice(ad);
                return (
                  <button
                    key={ad.id}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setIsDropdownOpen(false);
                      setActiveIndex(-1);
                      onSelectSuggestionAd?.(ad);
                    }}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
                      idx === activeIndex ? 'bg-emerald-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">{ad.title}</p>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                        <span className="font-semibold text-emerald-700">
                          {MAIN_CATEGORY_LABELS[ad.mainCategory] || ad.mainCategory}
                        </span>
                        {ad.location?.city && (
                          <span className="inline-flex items-center gap-0.5 truncate">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            {ad.location.city}
                          </span>
                        )}
                      </div>
                    </div>
                    {priceText && (
                      <span className="text-xs font-extrabold text-amber-600 shrink-0">
                        {priceText}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* View all results CTA */}
          {suggestions.totalMatches > 0 && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleTriggerSearch}
              className="w-full px-3.5 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <span>
                Voir les {suggestions.totalMatches} résultat{suggestions.totalMatches > 1 ? 's' : ''} pour « {internalValue.trim()} »
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

