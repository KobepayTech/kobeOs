import 'reflect-metadata';
import { GUARDS_METADATA, PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { User } from '../users/user.entity';
import { KobetechGuard } from './kobetech.guard';
import { KobetechController } from './kobetech.controller';
const owner = 'owner-test-id';
const context = (user?: { id: string; role: string }) => ({ switchToHttp: () => ({
  getRequest: () => ({ user }),
}) }) as unknown as ExecutionContext;
describe('Super Admin finance access', () => {
  const config = new ConfigService({ KOBETECH_SUPER_ADMIN_IDS: owner });
  const enabled = jest.fn(async () => true);
  const repo = { existsBy: enabled } as unknown as Repository<User>;
  beforeEach(() => enabled.mockClear());
  it('protects the finance GET with both existing guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, KobetechController)).toEqual([JwtAuthGuard, KobetechGuard]);
    expect(Reflect.getMetadata(PATH_METADATA, KobetechController.prototype.finance)).toBe('finance');
    expect(Reflect.getMetadata(METHOD_METADATA, KobetechController.prototype.finance)).toBe(RequestMethod.GET);
  });
  it.each([undefined, { id: 'different-admin', role: 'admin' }, { id: owner, role: 'user' }])('denies non-owner %p', async user => {
    expect(await new KobetechGuard(config, repo).canActivate(context(user))).toBe(false);
    expect(enabled).not.toHaveBeenCalled();
  });
  it('requires owner role in the database, not only the token', async () => {
    enabled.mockResolvedValueOnce(false);
    expect(await new KobetechGuard(config, repo).canActivate(context({ id: owner, role: 'admin' }))).toBe(false);
    expect(enabled).toHaveBeenCalledWith({ id: owner, role: 'admin' });
    expect(await new KobetechGuard(config, repo).canActivate(context({ id: owner, role: 'admin' }))).toBe(true);
  });
});
