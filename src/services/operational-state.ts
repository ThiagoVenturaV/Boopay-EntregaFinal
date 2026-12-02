import { firestoreDb } from '../lib/firestore';

export async function updateOperationalState(storeId: string, stateData: Record<string, unknown>) {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('operational_state_unavailable');
  }
  const docRef = firestoreDb.collection('operational_states').doc(storeId);
  await docRef.set({
    ...stateData,
    updatedAt: new Date().toISOString(),
  }, { merge: true });

  return { status: 'success', storeId };
}