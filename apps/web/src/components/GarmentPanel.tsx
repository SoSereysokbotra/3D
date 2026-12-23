import type { Garment } from "@contract";
import { assetUrl } from "@/lib/api";
import type { Outfit } from "@/lib/outfit";
import type { useResource } from "@/lib/use-resource";

const CATEGORIES: { category: Garment["category"]; label: string }[] = [
  { category: "top", label: "Tops" },
  { category: "outerwear", label: "Outerwear" },
  { category: "bottom", label: "Bottoms" },
  { category: "full-body", label: "Dresses and one-pieces" },
];

type Props = {
  garments: ReturnType<typeof useResource<Garment[]>>;
  onRetry: () => void;
  outfit: Outfit;
  onToggle: (garment: Garment) => void;
  onClear: () => void;
};

export function GarmentPanel({ garments, onRetry, outfit, onToggle, onClear }: Props) {
  return (
    <aside aria-labelledby="outfit-title" className="flex flex-col border-line bg-panel max-lg:border-t lg:w-88 lg:border-l">
      <div className="flex min-h-15 items-center justify-between px-5 py-3">
        <h2 id="outfit-title" className="font-semibold">
          Outfit
        </h2>
        {Object.keys(outfit).length > 0 && (
          <button className="rounded px-2 py-1 text-sm text-muted hover:text-ink" onClick={onClear}>
            Take everything off
          </button>
        )}
      </div>

      <div className="flex-1 space-y-6 px-5 pb-6 lg:overflow-y-auto">
        {garments.status === "loading" && <p className="text-sm text-muted">Loading garments…</p>}
        {garments.status === "error" && (
          <div className="space-y-3 text-sm">
            <p className="text-alert">{garments.message}</p>
            <button className="btn-quiet" onClick={onRetry}>
              Try again
            </button>
          </div>
        )}
        {garments.status === "ready" && garments.data.length === 0 && (
          <p className="text-sm text-muted">The catalog is empty. Add garments to public/models/catalog.json.</p>
        )}
        {garments.status === "ready" &&
          CATEGORIES.map(({ category, label }) => {
            const items = garments.data.filter((garment) => garment.category === category);
            if (items.length === 0) return null;
            return (
              <section key={category} aria-label={label}>
                <h3 className="mb-2 text-sm text-muted">{label}</h3>
                <ul className="grid grid-cols-2 gap-2">
                  {items.map((garment) => (
                    <li key={garment.id}>
                      <GarmentCard garment={garment} worn={outfit[category] === garment.id} onToggle={onToggle} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
      </div>
    </aside>
  );
}

function GarmentCard({ garment, worn, onToggle }: { garment: Garment; worn: boolean; onToggle: (garment: Garment) => void }) {
  return (
    <button
      aria-pressed={worn}
      disabled={!garment.available}
      onClick={() => onToggle(garment)}
      className="w-full overflow-hidden rounded-md border border-line bg-ground text-left transition-colors hover:border-muted disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-lamp aria-pressed:ring-1 aria-pressed:ring-lamp"
    >
      <span className="flex h-24 items-center justify-center bg-raised">
        {garment.thumbnailPath ? (
          // Served by the API and already small, so next/image has nothing to add.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={assetUrl(garment.thumbnailPath)} alt="" className="h-20 w-20 object-contain" />
        ) : (
          <span className="text-xs text-muted">No preview</span>
        )}
      </span>
      <span className="block px-3 py-2">
        <span className="block truncate text-sm font-medium">{garment.name}</span>
        <span className="block truncate text-xs text-muted">{garment.available ? garment.brand : "Model file missing"}</span>
      </span>
    </button>
  );
}
