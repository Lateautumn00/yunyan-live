import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Admin } from '@yunyan-live/shared';
import type { AdminTokenChecker, AdminTokenState } from '@yunyan-live/nest-shared';
import { hashAdminPassword, verifyAdminPassword } from './password-crypto';

export interface AdminListQuery {
  page: number;
  pageSize: number;
  keyword?: string;
}

const MAX_PAGE_SIZE = 100;

function clampPage(page: number, pageSize: number): { page: number; pageSize: number } {
  const safePage = Math.max(Math.floor(Number(page) || 1), 1);
  const safePageSize = Math.min(Math.max(Math.floor(Number(pageSize) || 20), 1), MAX_PAGE_SIZE);
  return { page: safePage, pageSize: safePageSize };
}

@Injectable()
export class AdminsService implements AdminTokenChecker {
  constructor(
    @InjectRepository(Admin)
    private repo: Repository<Admin>
  ) {}

  async findByUsername(username: string): Promise<Admin | null> {
    return this.repo.findOne({ where: { username } });
  }

  async findById(id: string): Promise<Admin | null> {
    return this.repo.findOne({ where: { id } });
  }

  async getState(adminId: string): Promise<AdminTokenState | null> {
    const admin = await this.repo.findOne({
      where: { id: adminId },
      select: { id: true, tokenVersion: true, status: true }
    });
    if (!admin) return null;
    return { tokenVersion: admin.tokenVersion, status: admin.status };
  }

  async verifyCredentials(username: string, password: string): Promise<Admin | null> {
    const admin = await this.findByUsername(username);
    if (!admin) return null;
    if (!verifyAdminPassword(password, admin.passwordHash)) return null;
    return admin;
  }

  async create(data: {
    username: string;
    email?: string;
    password: string;
    role: number;
  }): Promise<Admin> {
    const existing = await this.findByUsername(data.username);
    if (existing) {
      throw new Error('admin username already exists');
    }
    const admin = this.repo.create({
      username: data.username,
      email: data.email ?? null,
      passwordHash: await hashAdminPassword(data.password),
      role: data.role,
      status: 'active'
    });
    return this.repo.save(admin);
  }

  async bumpTokenVersion(id: string): Promise<void> {
    await this.repo
      .createQueryBuilder()
      .update(Admin)
      .set({ tokenVersion: () => 'token_version + 1' })
      .where('id = :id', { id })
      .execute();
  }

  async updateRole(id: string, role: number): Promise<void> {
    await this.repo.update(id, { role });
    await this.bumpTokenVersion(id);
  }

  async setStatus(id: string, status: string): Promise<void> {
    await this.repo.update(id, { status });
    await this.bumpTokenVersion(id);
  }

  async changePassword(id: string, oldPassword: string, newPassword: string): Promise<boolean> {
    const admin = await this.findById(id);
    if (!admin) return false;
    if (!verifyAdminPassword(oldPassword, admin.passwordHash)) return false;
    await this.repo.update(id, { passwordHash: await hashAdminPassword(newPassword) });
    await this.bumpTokenVersion(id);
    return true;
  }

  async resetPassword(id: string, newPassword: string): Promise<void> {
    await this.repo.update(id, { passwordHash: await hashAdminPassword(newPassword) });
    await this.bumpTokenVersion(id);
  }

  async remove(id: string): Promise<void> {
    await this.repo.delete(id);
  }

  async removeGuarded(
    id: string,
    actorId: string
  ): Promise<'ok' | 'not_found' | 'self' | 'last_superadmin'> {
    if (id === actorId) return 'self';
    return this.repo.manager.transaction(async em => {
      await em.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admins:superadmin']);
      const target = await em.findOne(Admin, { where: { id } });
      if (!target) return 'not_found';
      if (target.role === 1 && target.status === 'active') {
        const count = await em.count(Admin, { where: { role: 1, status: 'active' } });
        if (count <= 1) return 'last_superadmin';
      }
      await em.delete(Admin, id);
      return 'ok';
    });
  }

  async touchLastLogin(id: string): Promise<void> {
    await this.repo.update(id, { lastLoginAt: new Date() });
  }

  async list(query: AdminListQuery): Promise<{ total: number; items: Admin[] }> {
    const { page, pageSize } = clampPage(query.page, query.pageSize);
    const qb = this.repo.createQueryBuilder('a');
    if (query.keyword) {
      qb.andWhere('a.username LIKE :kw', { kw: `%${query.keyword}%` });
    }
    qb.orderBy('a.created_at', 'DESC');
    qb.skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    return { total, items };
  }
}
