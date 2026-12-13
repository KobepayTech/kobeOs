import { lazy } from 'react';
import type { AppManifest } from '@/os/types';

export const manifest: AppManifest = {
  id: 'subscriptions',
  name: 'Subscriptions',
  description: 'View your plans, module access, and available payment methods',
  icon: 'CreditCard',
  category: 'system',
  version: '1.0.0',
  width: 800,
  height: 640,
  minWidth: 320,
  minHeight: 300,
  singleton: true,
  requiresAuth: false,
  subscriptionTier: 'free',
  permissions: [],
  component: lazy(() => import('./index')),
};
