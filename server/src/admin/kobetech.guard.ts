import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity';

@Injectable()
export class KobetechGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async canActivate(context: ExecutionContext) {
    const { user } = context.switchToHttp().getRequest();
    const allowed = this.config.get<string>('KOBETECH_SUPER_ADMIN_IDS', '').split(',').map((id) => id.trim());
    if (!user?.id || user.role !== 'admin' || !allowed.includes(user.id)) return false;
    return this.users.existsBy({ id: user.id, role: 'admin' });
  }
}
