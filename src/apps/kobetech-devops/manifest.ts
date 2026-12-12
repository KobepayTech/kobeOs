import { lazy } from 'react';
import type { AppManifest } from '@/os/types';
export const manifest: AppManifest = {
  id: 'kobetech-devops',
  name: 'Kobetech DevOps',
  description: 'Preview workspace for release, feature-flag and issue tracking tools',
  icon: 'Code2',
  category: 'system',
  version: '1.0.0',
  width: 1100,
  height: 750,
  minWidth: 400,
  minHeight: 350,
  singleton: true,
  requiresAuth: true,
  permissions: [],
  subscriptionTier: 'pro',
  component: lazy(() => import('./index')),
};
