import { useEffect, useState } from 'react';
import { getActiveProductsCached, useCatalogRevision } from '@/services/productCache';
import type { Product } from '@/services/productService';

/** Every listed product by name, from the shared catalogue cache; null while loading. */
export function useActiveProducts(): Product[] | null {
  const revision = useCatalogRevision();
  const [products, setProducts] = useState<Product[] | null>(null);
  useEffect(() => {
    let live = true;
    getActiveProductsCached()
      .then((all) => live && setProducts(all.filter((p) => p.id).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => live && setProducts((p) => p ?? []));
    return () => {
      live = false;
    };
  }, [revision]);
  return products;
}
