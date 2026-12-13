import { lazy } from 'react';
import type { AppManifest } from '@/os/types';

export const manifest: AppManifest = {
  id: 'cargo-driver',
  name: 'Driver Mode',
  description: 'Driver availability and verified shipment assignments for operations staff',
  icon: 'Smartphone',
  category: 'erp',
  version: '1.0.0',
  width: 480,
  height: 800,
  minWidth: 360,
  minHeight: 500,
  singleton: true,
  requiresAuth: true,
  permissions: [],
  subscriptionTier: 'pro',
  component: lazy(() => import('./index')),
};
