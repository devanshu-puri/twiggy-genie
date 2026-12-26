import { useState, type FormEvent } from "react";
import { MapPin, X } from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type DietType, type User } from "../lib/api";
import {
  getCityHotspots,
  getDefaultCityAddress,
  isPresetHotspotAddress,
} from "../lib/cityHotspots";
import { translateDietLabel } from "../lib/i18n";
import { PAGE_STRINGS, trAllergen, trCity } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";

interface Props {
  user: User;
  onClose: () => void;
  onSave: (updates: {
    diet: DietType;
    allergens: string[];
    city: string;
    address: string;
    default_budget: number;
  }) => Promise<void>;
}

const CITY_KEYWORDS: Record<string, string[]> = {
  Bengaluru: ["bengaluru", "bangalore", "blr"],
  Mumbai: ["mumbai", "bombay", "thane", "navi mumbai"],
  Delhi: ["delhi", "new delhi", "ncr", "gurgaon", "noida"],
  Hyderabad: ["hyderabad", "hyd", "secunderabad"],
  Chennai: ["chennai", "madras"],
  Pune: ["pune", "poona", "pimpri"],
};

function findMismatchedCityInAddress(address: string, selectedCity: string): string | null {
  const lower = address.toLowerCase();
  if (!lower.trim()) return null;
  for (const [knownCity, keywords] of Object.entries(CITY_KEYWORDS)) {
    if (knownCity === selectedCity) continue;
    if (keywords.some((kw) => new RegExp(`\\b${kw}\\b`, "i").test(lower))) {
      return knownCity;
    }
  }
  return null;
}

export default function ProfileModal({ user, onClose, onSave }: Props) {
  const [diet, setDiet] = useState<DietType>(user.profile.diet);
  const [allergens, setAllergens] = useState<string[]>(user.profile.allergens);
  const [city, setCity] = useState<string>(user.profile.city);
  const [address, setAddress] = useState<string>(user.profile.address);
  const [budget, setBudget] = useState<string>(String(user.profile.default_budget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { language, t } = useLanguage();
  const ps = PAGE_STRINGS[language];
  const mismatchedCity = findMismatchedCityInAddress(address, city);

  const handleCityChange = (nextCity: string) => {
    setCity(nextCity);
    if (isPresetHotspotAddress(address)) {
      setAddress(getDefaultCityAddress(nextCity));
    }
  };

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({
        diet,
        allergens,
        city,
        address: address.trim() || `${city} City Center`,
        default_budget: Math.max(0, Number.parseInt(budget || "0", 10) || 0),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update profile.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="glass-panel w-full max-w-md space-y-4 rounded-2xl p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {ps.profileTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">{t.diet}</label>
          <div className="grid grid-cols-4 gap-2">
            {DIETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDiet(d)}
                className={`cursor-pointer rounded-lg border px-2 py-1.5 text-xs font-medium capitalize transition ${
                  diet === d
                    ? "border-amber-400/60 bg-amber-400/15 text-amber-200"
                    : "border-white/10 bg-white/5 text-[var(--text-muted)] hover:bg-white/10"
                }`}
              >
                {translateDietLabel(d, t)}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
            {ps.allergensToBlock}
          </label>
          <div className="flex flex-wrap gap-1.5">
            {ALLERGENS.map((item) => {
              const active = allergens.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => toggleAllergen(item)}
                  className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs transition ${
                    active
                      ? "border-red-400/50 bg-red-500/15 text-red-200"
                      : "border-white/10 bg-white/5 text-[var(--text-muted)] hover:bg-white/10"
                  }`}
                >
                  {trAllergen(item, language)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">{ps.cityLabel}</label>
            <select
              value={city}
              onChange={(e) => handleCityChange(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-[#0f131a] px-3 py-2 text-sm text-[var(--text-primary)]"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {trCity(c, language)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              {ps.defaultBudget}
            </label>
            <input
              type="number"
              min={0}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-[#0f131a] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
            {ps.lockedAddress}
          </label>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {getCityHotspots(city).map((spot) => {
              const selected =
                address.trim().toLowerCase() === spot.address.toLowerCase();
              return (
                <button
                  key={spot.address}
                  type="button"
                  onClick={() => setAddress(spot.address)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                    selected
                      ? "border-[#FC8019]/60 bg-[#FC8019]/15 text-[#FFD1B3]"
                      : "border-white/10 bg-white/5 text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                  }`}
                >
                  <MapPin className="h-3 w-3 shrink-0 text-[#FC8019]" />
                  {spot.label}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full rounded-lg border border-white/15 bg-[#0f131a] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
          {mismatchedCity ? (
            <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              <span>
                Address mentions {trCity(mismatchedCity, language)} while city is{" "}
                {trCity(city, language)}.
              </span>
              <button
                type="button"
                onClick={() => setAddress(getDefaultCityAddress(city))}
                className="shrink-0 cursor-pointer font-semibold text-amber-100 underline hover:text-white"
              >
                Use {getCityHotspots(city)[0]?.label ?? trCity(city, language)}
              </button>
            </div>
          ) : null}
        </div>

        {error ? <p className="text-xs text-red-300">{error}</p> : null}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-white/15 px-3.5 py-2 text-xs text-[var(--text-muted)] hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="cursor-pointer rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-[#111318] hover:bg-amber-300 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save profile"}
          </button>
        </div>
      </form>
    </div>
  );
}
