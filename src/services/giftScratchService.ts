import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '@/config/firebase';
import {
  newGiftCardId,
  readGiftCard,
  type GiftCardDraft,
  type GiftScratchCard,
  type GiftStatus,
} from '@/lib/giftScratch';

/**
 * Gift scratch cards shared on WhatsApp (see src/lib/giftScratch.ts).
 * Admins create, list and switch them off; the public page reads one card by
 * its id and stamps scratchedAt once (firestore.rules, giftScratchCards).
 */
const COLLECTION = 'giftScratchCards';
const LIST_LIMIT = 100;

export async function createGiftScratchCard(draft: GiftCardDraft, adminUid: string): Promise<string> {
  const id = newGiftCardId();
  await setDoc(doc(db, COLLECTION, id), {
    ...draft,
    status: 'active',
    createdBy: adminUid,
    createdAt: serverTimestamp(),
    scratchedAt: null,
  });
  return id;
}

/** The latest cards, newest first, live. */
export function subscribeGiftScratchCards(cb: (cards: GiftScratchCard[]) => void, onError: (err: unknown) => void) {
  return onSnapshot(
    query(collection(db, COLLECTION), orderBy('createdAt', 'desc'), limit(LIST_LIMIT)),
    (snap) =>
      cb(
        snap.docs
          .map((d) => readGiftCard(d.id, d.data()))
          .filter((c): c is GiftScratchCard => !!c),
      ),
    onError,
  );
}

/** One card for the public page. null = no such card (or it cannot be shown). Throws on a network error. */
export async function getGiftScratchCard(id: string): Promise<GiftScratchCard | null> {
  const snap = await getDoc(doc(db, COLLECTION, id));
  return snap.exists() ? readGiftCard(snap.id, snap.data()) : null;
}

/** Stamp the card scratched. The rules allow it once, on an active card, and only this field. */
export function markGiftScratched(id: string) {
  return updateDoc(doc(db, COLLECTION, id), { scratchedAt: serverTimestamp() });
}

export function setGiftScratchStatus(id: string, status: GiftStatus) {
  return updateDoc(doc(db, COLLECTION, id), { status });
}
