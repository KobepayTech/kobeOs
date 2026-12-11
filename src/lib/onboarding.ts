import { api } from './api';

export type OnboardingStep =
  | 'PROFILE_CREATION'
  | 'BUSINESS_SETUP'
  | 'APPS_INSTALLATION'
  | 'COMPLETED';

export interface OnboardingStepState {
  step: Exclude<OnboardingStep, 'COMPLETED'>;
  done: boolean;
  skipped: boolean;
}

export interface OnboardingState {
  status: OnboardingStep;
  steps: OnboardingStepState[];
  completed: boolean;
  completedCount: number;
  totalCount: number;
}

/** Everything the checklist needs to render one row. */
export const STEP_COPY: Record<Exclude<OnboardingStep, 'COMPLETED'>, {
  title: string;
  detail: string;
  action: string;
  /** Desktop route the action opens. */
  href?: string;
  sw: { title: string; detail: string; action: string };
}> = {
  PROFILE_CREATION: {
    title: 'Add your name',
    detail: 'So receipts, reports and messages show who they came from.',
    action: 'Open settings',
    href: '/settings',
    sw: { title: 'Ongeza jina lako', detail: 'Jina lako litaonekana kwenye stakabadhi, ripoti na ujumbe.', action: 'Fungua mipangilio' },
  },
  BUSINESS_SETUP: {
    title: 'Name your business',
    detail: 'Used on your storefront, receipts and invoices.',
    action: 'Open business setup',
    sw: { title: 'Ipe biashara yako jina', detail: 'Jina litatumika kwenye duka lako, stakabadhi na ankara.', action: 'Anza kuandaa biashara' },
  },
  APPS_INSTALLATION: {
    title: 'Install the apps you need',
    detail: 'Choose only the apps you need for your work.',
    action: 'Open App Store',
    href: '/store',
    sw: { title: 'Sakinisha programu unazohitaji', detail: 'Chagua programu muhimu kwa kazi yako.', action: 'Fungua duka la programu' },
  },
};

/**
 * The server derives progress from real records, so this is a read, not a
 * cursor the client advances. A failure is never fatal: KobeOS runs offline,
 * and a checklist must not be able to block someone from using their shop.
 */
export async function fetchOnboarding(signal?: AbortSignal): Promise<OnboardingState | null> {
  try {
    const value = await api<OnboardingState>('/onboarding', signal ? { signal, offlineFallback: false } : {});
    if (!value || typeof value.completed !== 'boolean' || !Array.isArray(value.steps)
      || !Number.isFinite(value.completedCount) || !Number.isFinite(value.totalCount)
      || value.steps.some((row) => !row || !Object.hasOwn(STEP_COPY, row.step)
        || typeof row.done !== 'boolean' || typeof row.skipped !== 'boolean')) return null;
    return value;
  } catch {
    return null;
  }
}

export async function skipOnboardingStep(step: OnboardingStepState['step']): Promise<OnboardingState | null> {
  try {
    return await api<OnboardingState>('/onboarding/skip', {
      method: 'POST',
      body: JSON.stringify({ step }),
      offlineFallback: false,
    });
  } catch {
    return null;
  }
}

export async function dismissOnboarding(): Promise<OnboardingState | null> {
  try {
    return await api<OnboardingState>('/onboarding/dismiss', {
      method: 'POST',
      body: '{}',
      offlineFallback: false,
    });
  } catch {
    return null;
  }
}
