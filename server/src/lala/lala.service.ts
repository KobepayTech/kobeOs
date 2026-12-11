import { LalaIdentityService } from './lala-identity.service';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { HotelBooking, HotelGuest, HotelMenuItem, HotelRoom, HotelTenant } from '../hotel/hotel.entity';
import { PlatformEventsService, PlatformNotificationService } from '../platform/platform.service';
import { CloudOutboxRecord, CloudRoomAllotment } from '../cloud-continuity/continuity.entity';
import { blocksLocalSale, windowsOverlap } from '../cloud-continuity/continuity.rules';
import type { CloudBookingPayload } from '../cloud-continuity/continuity.service';
import { normalizePhone } from '../commerce/commerce.rules';
import {
  HotelLoyaltyAccount, HotelLoyaltyProgram, LalaGuestFolio, LalaHotelOffer, LalaHotelProfile,
  LalaPassport, LalaReview, LalaRewardsAccount, LalaReverseRequest, LalaRoomInventory,
  LalaRoomType, VerifiedStay, LalaCorporateAccount, LalaGroupBookingRequest,
} from './lala.entity';

const code = (prefix: string) => `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
const dateOnly = (value: string | Date) => new Date(value).toISOString().slice(0, 10);

@Injectable()
export class LalaService {
  private readonly logger = new Logger(LalaService.name);
  constructor(
    private readonly ds: DataSource,
    @InjectRepository(LalaHotelProfile) private readonly profiles: Repository<LalaHotelProfile>,
    @InjectRepository(LalaRoomType) private readonly roomTypes: Repository<LalaRoomType>,
    @InjectRepository(LalaRoomInventory) private readonly inventory: Repository<LalaRoomInventory>,
    @InjectRepository(LalaPassport) private readonly passports: Repository<LalaPassport>,
    @InjectRepository(LalaReverseRequest) private readonly requests: Repository<LalaReverseRequest>,
    @InjectRepository(LalaHotelOffer) private readonly offers: Repository<LalaHotelOffer>,
    @InjectRepository(HotelTenant) private readonly hotels: Repository<HotelTenant>,
    @InjectRepository(HotelRoom) private readonly rooms: Repository<HotelRoom>,
    @InjectRepository(HotelBooking) private readonly bookings: Repository<HotelBooking>,
    @InjectRepository(HotelGuest) private readonly guests: Repository<HotelGuest>,
    private readonly events: PlatformEventsService,
    private readonly notifications: PlatformNotificationService,
    private readonly identity: LalaIdentityService,
  ) {}

  private repo<T extends object>(entity: new () => T): Repository<T> { return this.ds.getRepository(entity); }

  async saveProfile(ownerId: string, hotelId: string, input: Partial<LalaHotelProfile>) {
    const hotel = await this.hotels.findOne({ where: { ownerId, id: hotelId } });
    if (!hotel) throw new NotFoundException('Hotel not found');
    let row = await this.profiles.findOne({ where: { ownerId, hotelId } });
    row ??= this.profiles.create({ ownerId, hotelId, listed: false, description: '', starRating: 0, amenities: [], images: [], latitude: '', longitude: '', policies: {}, lastMinuteEnabled: true, reverseOffersEnabled: true, guestRating: 0, verifiedReviewCount: 0 });
    const safe = { ...input };
    delete (safe as { id?: string }).id; delete (safe as { ownerId?: string }).ownerId; delete (safe as { hotelId?: string }).hotelId;
    Object.assign(row, safe);
    return this.profiles.save(row);
  }

  async saveRoomType(ownerId: string, hotelId: string, input: Partial<LalaRoomType> & { name: string }) {
    if (!await this.hotels.findOne({ where: { ownerId, id: hotelId } })) throw new NotFoundException('Hotel not found');
    let row = await this.roomTypes.findOne({ where: { ownerId, hotelId, name: input.name } });
    row ??= this.roomTypes.create({ ownerId, hotelId, name: input.name, description: '', capacity: 2, baseRate: 0, currency: 'TZS', amenities: [], images: [], active: true });
    Object.assign(row, input, { ownerId, hotelId });
    return this.roomTypes.save(row);
  }

  listMine(ownerId: string) {
    return this.hotels.find({ where: { ownerId }, order: { createdAt: 'ASC' } }).then(async (hotels) => Promise.all(hotels.map(async (hotel) => ({
      hotel,
      profile: await this.profiles.findOne({ where: { ownerId, hotelId: hotel.id } }),
      rooms: await this.rooms.find({ where: { ownerId, hotelId: hotel.id }, select: ['id', 'roomNumber', 'type', 'status'], order: { roomNumber: 'ASC' } }),
      pendingCloudBookings: await this.bookings.find({
        where: { ownerId, hotelId: hotel.id, cloudOriginId: Not(IsNull()), status: 'PENDING' },
        select: ['id', 'roomId', 'checkIn', 'checkOut', 'guestCount'], order: { createdAt: 'DESC' },
      }),
      allotments: await this.repo(CloudRoomAllotment).find({ where: { ownerId, hotelId: hotel.id, status: 'ACTIVE' }, order: { fromDate: 'ASC' } }),
      roomTypes: await this.roomTypes.find({ where: { ownerId, hotelId: hotel.id } }),
      loyalty: await this.repo(HotelLoyaltyProgram).findOne({ where: { ownerId, hotelId: hotel.id } }),
    }))));
  }

  async decideCloudRequest(ownerId: string, hotelId: string, bookingId: string, status: 'CONFIRMED' | 'CANCELLED') {
    const result = await this.bookings.update(
      { id: bookingId, ownerId, hotelId, status: 'PENDING', cloudOriginId: Not(IsNull()) }, { status },
    );
    if (!result.affected) throw new ConflictException('This booking request is no longer pending.');
    return { id: bookingId, status };
  }

  async setInventory(ownerId: string, hotelId: string, input: { roomTypeId: string; from: string; to: string; availableRooms: number; rate: number; currency?: string }) {
    const roomType = await this.roomTypes.findOne({ where: { ownerId, hotelId, id: input.roomTypeId } });
    if (!roomType) throw new NotFoundException('Room type not found');
    const from = new Date(input.from); const to = new Date(input.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from) throw new BadRequestException('Invalid inventory date range');
    const rows: LalaRoomInventory[] = [];
    for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const stayDate = dateOnly(d);
      let row = await this.inventory.findOne({ where: { hotelId, roomTypeId: roomType.id, stayDate } });
      row ??= this.inventory.create({ hotelId, roomTypeId: roomType.id, stayDate, availableRooms: input.availableRooms, rate: input.rate, currency: input.currency ?? roomType.currency, source: 'KOBEOS', verifiedAt: new Date() });
      row.availableRooms = input.availableRooms; row.rate = input.rate; row.currency = input.currency ?? roomType.currency; row.source = 'KOBEOS'; row.verifiedAt = new Date();
      rows.push(await this.inventory.save(row));
    }
    return rows;
  }

  private cloudBookingEnabled() {
    return process.env.LALA_CLOUD_BOOKING_ENABLED === 'true' && !process.env.CONTINUITY_PEER_URL;
  }

  private async bookingMode(manager: EntityManager, room: HotelRoom, checkIn?: string, checkOut?: string) {
    if (!checkIn || !checkOut) return 'request';
    const allotments = await manager.getRepository(CloudRoomAllotment).find({
      where: { ownerId: room.ownerId, hotelId: room.hotelId ?? undefined, roomId: room.id },
    });
    if (this.cloudBookingEnabled()) {
      const active = allotments.filter(a => a.status === 'ACTIVE')
        .sort((a, b) => dateOnly(a.fromDate).localeCompare(dateOnly(b.fromDate)));
      let coveredThrough = checkIn;
      for (const allotment of active) {
        const from = dateOnly(allotment.fromDate);
        const to = dateOnly(allotment.toDate);
        if (from <= coveredThrough && to > coveredThrough) coveredThrough = to;
      }
      return coveredThrough >= checkOut ? 'instant' : 'request';
    }
    const ownedByCloud = allotments.some(a => blocksLocalSale(a.status, a.acknowledgedAt)
      && windowsOverlap(new Date(checkIn), new Date(checkOut), new Date(a.fromDate), new Date(a.toDate)));
    return ownedByCloud ? 'blocked' : 'request';
  }

  private async availableRoomIds(hotelId: string, checkIn?: string, checkOut?: string) {
    const rooms = await this.rooms.find({ where: { hotelId, status: In(['available', 'reserved']) } });
    if (!checkIn || !checkOut) return rooms.filter((r) => r.status === 'available');
    const conflicts = await this.bookings.createQueryBuilder('b').select('b.roomId', 'roomId')
      .where('b.hotelId = :hotelId', { hotelId }).andWhere("b.status IN ('PENDING','CONFIRMED','CHECKED_IN')")
      .andWhere('b.checkIn < :checkOut', { checkOut }).andWhere('b.checkOut > :checkIn', { checkIn }).getRawMany<{ roomId: string }>();
    const blocked = new Set(conflicts.map((c) => c.roomId));
    return rooms.filter((r) => !blocked.has(r.id) && r.status !== 'maintenance');
  }

  async publicHealth() {
    const [hotelCount, bookableRoomCount, profileCount] = await Promise.all([
      this.hotels.count(),
      this.rooms.count({ where: { status: In(['available', 'reserved']) } }),
      this.profiles.count(),
    ]);
    return {
      status: 'ok',
      service: 'lala',
      database: 'ready',
      hotelCount,
      bookableRoomCount,
      profileCount,
      checkedAt: new Date().toISOString(),
    };
  }

  async search(query: { destination?: string; checkIn?: string; checkOut?: string; guests?: string; maxPrice?: string; amenity?: string; lastMinute?: string }) {
    // Every hotel appears on Lala by default. The Lala profile is optional
    // enrichment (photos, description, rating); the only thing that hides a
    // hotel is an explicit `hiddenFromLala` opt-out. A hotel still needs at
    // least one bookable room for the dates to show up.
    const [hotels, profiles] = await Promise.all([
      this.hotels.find({ order: { createdAt: 'ASC' } }),
      this.profiles.find(),
    ]);
    const pmap = new Map(profiles.map((p) => [p.hotelId, p]));

    // One pass over available menu items → which hotels can take food orders.
    // A menu item is either hotel-specific (hotelId) or owner-global (hotelId
    // NULL, applies to all that owner's hotels).
    const menuItems = await this.repo(HotelMenuItem).find({ where: { available: true } });
    const foodHotelIds = new Set<string>();
    const foodOwnerIds = new Set<string>();
    for (const m of menuItems) {
      if (m.hotelId) foodHotelIds.add(m.hotelId);
      else if (m.ownerId) foodOwnerIds.add(m.ownerId);
    }

    const defaultProfile = { description: '', amenities: [] as string[], images: [] as string[], guestRating: 0, verifiedReviewCount: 0, lastMinuteEnabled: true, reverseOffersEnabled: true };
    const rows: Array<{ hotel: Record<string, unknown>; profile: Record<string, unknown>; availableRooms: Array<Record<string, unknown>>; foodAvailable: boolean; verifiedAvailabilityAt: string }> = [];
    for (const hotel of hotels) {
      const profile = pmap.get(hotel.id);
      if (profile?.hiddenFromLala) continue;
      const amenities = profile?.amenities ?? [];
      if (query.destination && !`${hotel.name} ${hotel.location}`.toLowerCase().includes(query.destination.toLowerCase())) continue;
      if (query.amenity && !amenities.some((a) => a.toLowerCase().includes(query.amenity!.toLowerCase()))) continue;
      if (query.lastMinute === 'true' && !(profile?.lastMinuteEnabled ?? true)) continue;
      const available = await this.availableRoomIds(hotel.id, query.checkIn, query.checkOut);
      const guestCount = Number(query.guests) || 1;
      const candidates = available.filter((r) => r.capacity >= guestCount && (!query.maxPrice || Number(r.rate) <= Number(query.maxPrice)));
      const eligible = (await Promise.all(candidates.map(async room => ({
        id: room.id, roomNumber: room.roomNumber, type: room.type, rate: Number(room.rate),
        currency: room.currency, capacity: room.capacity, imageUrl: room.imageUrl ?? '',
        bookingMode: await this.bookingMode(this.ds.manager, room, query.checkIn, query.checkOut),
      })))).filter(room => room.bookingMode !== 'blocked'
        && (room.bookingMode === 'instant' || !this.cloudBookingEnabled() || profile?.policies?.allowCloudRequests === true));
      if (!eligible.length) continue;
      rows.push({
        hotel: { id: hotel.id, slug: hotel.slug, name: hotel.name, location: hotel.location, phone: hotel.phone, currency: hotel.currency, logoUrl: hotel.logoUrl },
        profile: profile ? { description: profile.description, amenities: profile.amenities, images: profile.images, freeCancellation: profile.policies?.freeCancellation === true, cancellationTerms: typeof profile.policies?.cancellationTerms === 'string' ? profile.policies.cancellationTerms : '', guestRating: profile.guestRating, verifiedReviewCount: profile.verifiedReviewCount, lastMinuteEnabled: profile.lastMinuteEnabled, reverseOffersEnabled: profile.reverseOffersEnabled } : defaultProfile,
        availableRooms: eligible,
        foodAvailable: foodHotelIds.has(hotel.id) || foodOwnerIds.has(hotel.ownerId),
        verifiedAvailabilityAt: new Date().toISOString(),
      });
    }
    return rows.sort((a, b) => Number(b.profile.guestRating) - Number(a.profile.guestRating));
  }

  async passport(input: { phoneToken?: string; phone: string; name: string; email?: string; nationality?: string; preferences?: Record<string, unknown>; privacy?: Record<string, boolean> }) {
    const phone = await this.identity.authorize(input.phone, input.phoneToken);
    if (!phone || !input.name?.trim()) throw new BadRequestException('Name and phone are required');
    let row = await this.passports.findOne({ where: { phone } });
    row ??= this.passports.create({ passportNumber: code('LALA'), qrToken: randomBytes(24).toString('base64url'), phone, name: input.name.trim(), email: '', nationality: '', preferences: {}, privacy: { shareName: true, sharePhone: true, shareHistory: false }, active: true });
    row.qrToken = randomBytes(24).toString('base64url');
    row.active = true;
    row.name = input.name.trim(); row.email = input.email?.trim().toLowerCase() ?? row.email; row.nationality = input.nationality?.trim() ?? row.nationality;
    if (input.preferences) row.preferences = input.preferences; if (input.privacy) row.privacy = { ...row.privacy, ...input.privacy };
    row = await this.passports.save(row);
    let rewards = await this.repo(LalaRewardsAccount).findOne({ where: { passportId: row.id } });
    rewards ??= await this.repo(LalaRewardsAccount).save(this.repo(LalaRewardsAccount).create({ passportId: row.id, points: 0, tier: 'Explorer', verifiedStays: 0 }));
    return { passport: row, rewards, qrUrl: `/lala/passport/${row.qrToken}` };
  }

  async passportByToken(qrToken: string) {
    const row = await this.passports.findOne({ where: { qrToken, active: true } });
    if (!row) throw new NotFoundException('Passport not found');
    const [stays, hotelAccounts, rewards, folios] = await Promise.all([
      row.privacy.shareHistory ? this.repo(VerifiedStay).find({ where: { passportId: row.id }, order: { checkOut: 'DESC' }, take: 20 }) : Promise.resolve([]),
      this.repo(HotelLoyaltyAccount).find({ where: { passportId: row.id }, order: { updatedAt: 'DESC' } }),
      this.repo(LalaRewardsAccount).findOne({ where: { passportId: row.id } }),
      this.repo(LalaGuestFolio).find({ where: { passportId: row.id }, order: { createdAt: 'DESC' }, take: 50 }),
    ]);
    const activeBookingIds = folios.map((folio) => folio.bookingId);
    const activeBookings = activeBookingIds.length
      ? await this.bookings.find({ where: { id: In(activeBookingIds), status: In(this.cloudBookingEnabled() ? ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED'] : ['PENDING', 'CONFIRMED', 'CHECKED_IN']) }, order: { checkIn: 'ASC' } })
      : [];
    const hotelIds = [...new Set([...hotelAccounts.map((account) => account.hotelId), ...activeBookings.map((booking) => booking.hotelId).filter((id): id is string => !!id)])];
    const roomIds = [...new Set(activeBookings.map((booking) => booking.roomId))];
    const [hotels, rooms] = await Promise.all([
      hotelIds.length ? this.hotels.find({ where: { id: In(hotelIds) } }) : Promise.resolve([]),
      roomIds.length ? this.rooms.find({ where: { id: In(roomIds) } }) : Promise.resolve([]),
    ]);
    return {
      passport: { passportNumber: row.passportNumber, name: row.privacy.shareName ? row.name : 'Lala guest', phone: row.privacy.sharePhone ? row.phone : '', nationality: row.nationality, preferences: row.preferences },
      stays,
      rewards,
      hotelLoyalty: hotelAccounts.map((account) => ({ ...account, hotelName: hotels.find((hotel) => hotel.id === account.hotelId)?.name ?? 'Hotel loyalty' })),
      activeBookings: activeBookings.map((booking) => ({
        id: booking.id,
        hotelId: booking.hotelId,
        hotelName: hotels.find((hotel) => hotel.id === booking.hotelId)?.name ?? 'Hotel',
        roomNumber: rooms.find((room) => room.id === booking.roomId)?.roomNumber ?? '',
        roomType: rooms.find((room) => room.id === booking.roomId)?.type ?? '',
        checkIn: dateOnly(booking.checkIn),
        checkOut: dateOnly(booking.checkOut),
        status: booking.status,
        totalAmount: Number(booking.totalAmount),
        currency: booking.currency,
      })),
    };
  }

  private bookingDates(checkIn: string, checkOut: string) {
    const inDate = new Date(checkIn);
    const outDate = new Date(checkOut);
    if (Number.isNaN(inDate.getTime()) || Number.isNaN(outDate.getTime()) || outDate <= inDate) {
      throw new BadRequestException('Check-out must be after check-in');
    }
    if (dateOnly(inDate) < dateOnly(new Date())) throw new BadRequestException('Check-in cannot be in the past');
    const nights = Math.max(1, Math.ceil((outDate.getTime() - inDate.getTime()) / 86_400_000));
    return { inDate, outDate, nights };
  }

  private async createBookingRecord(
    tx: EntityManager,
    passport: LalaPassport,
    hotel: HotelTenant,
    input: { roomId: string; checkIn: string; checkOut: string; guests?: number },
    pricing?: { totalAmount: number; currency: string },
    quote?: { rate: number; currency: string; bookingId: string },
  ) {
    const { inDate, outDate, nights } = this.bookingDates(input.checkIn, input.checkOut);
    const guestCount = Math.max(1, Math.floor(Number(input.guests) || 1));
    const room = await tx.getRepository(HotelRoom).createQueryBuilder('room')
      .setLock('pessimistic_write')
      .where('room.id = :roomId', { roomId: input.roomId })
      .andWhere('room.hotelId = :hotelId', { hotelId: hotel.id })
      .getOne();
    if (!room || !['available', 'reserved'].includes(room.status) || room.capacity < guestCount) {
      throw new BadRequestException('Room is not available for those dates');
    }
    const cloud = this.cloudBookingEnabled();
    const profile = await tx.getRepository(LalaHotelProfile).findOne({ where: { hotelId: hotel.id, ownerId: hotel.ownerId } });
    if (profile?.hiddenFromLala) throw new NotFoundException('Hotel not found');
    const mode = await this.bookingMode(tx, room, dateOnly(inDate), dateOnly(outDate));
    if (mode === 'blocked') throw new ConflictException('These nights are reserved for the cloud booking service.');
    if (cloud && mode === 'request' && profile?.policies?.allowCloudRequests !== true) {
      throw new ConflictException('The hotel has no cloud availability for these dates.');
    }
    if (cloud && !pricing) {
      const retry = await tx.getRepository(HotelBooking).createQueryBuilder('booking')
        .innerJoin(LalaGuestFolio, 'folio', 'folio.bookingId = booking.id AND folio.passportId = :passportId', { passportId: passport.id })
        .where('booking.roomId = :roomId AND booking.checkIn = :checkIn AND booking.checkOut = :checkOut', {
          roomId: room.id, checkIn: dateOnly(inDate), checkOut: dateOnly(outDate),
        })
        .andWhere("booking.status IN ('PENDING','CONFIRMED')")
        .andWhere('booking.guestCount = :guestCount', { guestCount }).getOne();
      if (retry) return { booking: retry, room, nights, replayed: true };
    }
    if (quote && (Number(room.rate) !== quote.rate || room.currency !== quote.currency)) {
      throw new ConflictException('The quoted rate changed. Search for rooms again.');
    }
    const conflicts = await tx.getRepository(HotelBooking).createQueryBuilder('b')
      .where('b.roomId = :roomId', { roomId: room.id })
      .andWhere("b.status IN ('PENDING','CONFIRMED','CHECKED_IN')")
      .andWhere('b.checkIn < :checkOut', { checkOut: input.checkOut })
      .andWhere('b.checkOut > :checkIn', { checkIn: input.checkIn })
      .getCount();
    if (conflicts > 0) throw new ConflictException('Room was just booked. Choose another room.');

    let guest = await tx.getRepository(HotelGuest).findOne({ where: { ownerId: hotel.ownerId, hotelId: hotel.id, phone: passport.phone } });
    guest ??= await tx.getRepository(HotelGuest).save(tx.getRepository(HotelGuest).create({
      ownerId: hotel.ownerId,
      hotelId: hotel.id,
      name: passport.name,
      phone: passport.phone,
      email: passport.email || null,
      nationality: passport.nationality || null,
    }));

    const totalAmount = pricing ? Number(pricing.totalAmount) : Number(room.rate) * nights;
    if (!Number.isFinite(totalAmount) || totalAmount < 0) throw new BadRequestException('Invalid booking price');
    const booking = await tx.getRepository(HotelBooking).save(tx.getRepository(HotelBooking).create({
      ownerId: hotel.ownerId,
      hotelId: hotel.id,
      roomId: room.id,
      guestId: guest.id,
      checkIn: inDate,
      checkOut: outDate,
      guestCount,
      ...(quote ? { id: quote.bookingId } : {}),
      status: mode === 'instant' ? 'CONFIRMED' : 'PENDING',
      totalAmount,
      currency: pricing?.currency || room.currency,
    }));
    await tx.getRepository(LalaGuestFolio).save(tx.getRepository(LalaGuestFolio).create({
      bookingId: booking.id,
      hotelId: hotel.id,
      passportId: passport.id,
      roomCharges: booking.totalAmount,
      foodCharges: 0,
      otherCharges: 0,
      payments: 0,
      status: 'OPEN',
    }));
    if (cloud) {
      const payload: CloudBookingPayload = {
        roomId: room.id, guestName: passport.name, guestPhone: passport.phone,
        checkIn: dateOnly(inDate), checkOut: dateOnly(outDate),
        guestCount, totalAmount, currency: booking.currency, status: booking.status === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING',
      };
      const outbox = tx.getRepository(CloudOutboxRecord);
      await outbox.save(outbox.create({ ownerId: hotel.ownerId, kind: 'BOOKING', originId: booking.id, payload: JSON.stringify(payload) }));
    }
    return { booking, room, nights, replayed: false };
  }

  private async announceBooking(
    passport: LalaPassport,
    hotel: HotelTenant,
    input: { checkIn: string; checkOut: string },
    booking: HotelBooking,
  ) {
    await this.events.emit({ ownerId: hotel.ownerId, eventName: 'hotel.booking_created', aggregateType: 'HotelBooking', aggregateId: booking.id, payload: { hotelId: hotel.id, source: 'lala', passportId: passport.id } });
    await this.notifications.send({
      ownerId: hotel.ownerId,
      recipientKey: passport.id,
      phone: passport.phone,
      title: 'Lala booking received',
      body: `${hotel.name}: booking ${booking.id.slice(0, 8)} received for ${input.checkIn} to ${input.checkOut}.`,
      actionUrl: `/lala/passport/${passport.qrToken}`,
      channels: ['IN_APP', 'PUSH', 'SMS', 'WHATSAPP'],
    });
  }

  async book(input: { hotelId: string; roomId: string; passportToken: string; checkIn: string; checkOut: string; guests?: number }) {
    const [passport, hotel] = await Promise.all([
      this.passports.findOne({ where: { qrToken: input.passportToken, active: true } }),
      this.hotels.findOne({ where: { id: input.hotelId } }),
    ]);
    if (!passport) throw new BadRequestException('Valid Lala Passport is required');
    if (!hotel) throw new NotFoundException('Hotel not found');
    this.bookingDates(input.checkIn, input.checkOut);
    const result = await this.ds.transaction((tx) => this.createBookingRecord(tx, passport, hotel, input));
    if (!result.replayed) {
      await this.announceBooking(passport, hotel, input, result.booking).catch(() => {
        this.logger.warn(`Notification failed for saved Lala booking ${result.booking.id}`);
      });
    }
    return { booking: result.booking, hotel: hotel.name, room: result.room.roomNumber, nights: result.nights };
  }

  /**
   * Internal only: the WhatsApp channel calls this after checking Meta's signature and
   * binding the signed quote to the sender and an approved hotel.
   * Never expose the passport token or send a second notification channel.
   */
  async bookFromVerifiedWhatsApp(
    identity: { phone: string; name: string },
    input: { hotelId: string; roomId: string; checkIn: string; checkOut: string; guests: number; rate: number; currency: string; bookingId: string },
  ) {
    if (!this.cloudBookingEnabled() || !/^\+[1-9]\d{9,14}$/.test(identity.phone)) {
      throw new BadRequestException('WhatsApp booking pilot is not available');
    }
    this.bookingDates(input.checkIn, input.checkOut);
    return this.ds.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lala-whatsapp:${identity.phone}`]);
      const hotel = await tx.getRepository(HotelTenant).findOneBy({ id: input.hotelId });
      if (!hotel) throw new NotFoundException('Hotel not found');
      const repo = tx.getRepository(LalaPassport);
      let passport = await repo.findOneBy({ phone: identity.phone });
      if (passport && !passport.active) throw new BadRequestException('This Lala passport is inactive');
      if (!passport) {
        passport = await repo.save(repo.create({
          phone: identity.phone, name: identity.name.trim().slice(0, 120) || 'WhatsApp guest',
          passportNumber: code('LALA'), qrToken: randomBytes(24).toString('base64url'), active: true,
        }));
      }
      const previous = await tx.getRepository(HotelBooking).findOneBy({ id: input.bookingId, hotelId: hotel.id });
      if (previous) {
        const folio = await tx.getRepository(LalaGuestFolio).findOneBy({ bookingId: previous.id, passportId: passport.id });
        if (!folio) throw new ConflictException('Reservation does not match the current guest');
        return { booking: previous, hotel: hotel.name };
      }
      const result = await this.createBookingRecord(tx, passport, hotel, input, undefined, input);
      return { booking: result.booking, hotel: hotel.name };
    });
  }

  async acceptOffer(passportToken: string, requestId: string, offerId: string) {
    const passport = await this.passports.findOne({ where: { qrToken: passportToken, active: true } });
    if (!passport) throw new BadRequestException('Valid Lala Passport is required');

    const accepted = await this.ds.transaction(async (tx) => {
      const request = await tx.getRepository(LalaReverseRequest).createQueryBuilder('request')
        .setLock('pessimistic_write')
        .where('request.id = :requestId', { requestId })
        .getOne();
      if (!request || request.passportId !== passport.id) throw new NotFoundException('Request not found');
      if (request.status !== 'OPEN') throw new ConflictException('This request is no longer open');

      const offer = await tx.getRepository(LalaHotelOffer).createQueryBuilder('offer')
        .setLock('pessimistic_write')
        .where('offer.id = :offerId', { offerId })
        .andWhere('offer.requestId = :requestId', { requestId })
        .getOne();
      if (!offer || offer.status !== 'ACTIVE') throw new NotFoundException('Active offer not found');
      if (offer.expiresAt <= new Date()) throw new BadRequestException('This offer has expired');

      const hotel = await tx.getRepository(HotelTenant).findOne({ where: { id: offer.hotelId } });
      if (!hotel) throw new NotFoundException('Hotel not found');
      const result = await this.createBookingRecord(tx, passport, hotel, {
        roomId: offer.roomId,
        checkIn: request.checkIn,
        checkOut: request.checkOut,
        guests: request.guests,
      }, { totalAmount: Number(offer.totalPrice), currency: offer.currency });

      request.status = 'ACCEPTED';
      offer.status = 'ACCEPTED';
      await Promise.all([
        tx.getRepository(LalaReverseRequest).save(request),
        tx.getRepository(LalaHotelOffer).save(offer),
      ]);
      await tx.getRepository(LalaHotelOffer).createQueryBuilder()
        .update()
        .set({ status: 'WITHDRAWN' })
        .where('requestId = :requestId', { requestId })
        .andWhere('id <> :offerId', { offerId })
        .andWhere("status = 'ACTIVE'")
        .execute();

      return { hotel, request, offer, ...result };
    });

    await this.announceBooking(passport, accepted.hotel, accepted.request, accepted.booking);
    return {
      booking: accepted.booking,
      hotel: accepted.hotel.name,
      room: accepted.room.roomNumber,
      nights: accepted.nights,
      offerId: accepted.offer.id,
      requestId: accepted.request.id,
    };
  }

  async saveLoyaltyProgram(ownerId: string, hotelId: string, input: Partial<HotelLoyaltyProgram>) {
    if (!await this.hotels.findOne({ where: { id: hotelId, ownerId } })) throw new NotFoundException('Hotel not found');
    const repo = this.repo(HotelLoyaltyProgram);
    let row = await repo.findOne({ where: { ownerId, hotelId } });
    row ??= repo.create({ ownerId, hotelId, name: 'Hotel Loyalty', active: true, programType: 'POINTS', pointsPerCurrencyUnit: 1, welcomePoints: 0, expiryDays: 365, eligibility: {}, tiers: [], rewards: [] });
    Object.assign(row, input, { ownerId, hotelId }); return repo.save(row);
  }

  async completeStay(ownerId: string, bookingId: string) {
    const booking = await this.bookings.findOne({ where: { id: bookingId, ownerId } });
    if (!booking || !booking.hotelId) throw new NotFoundException('Booking not found');
    const existing = await this.repo(VerifiedStay).findOne({ where: { bookingId } });
    if (existing) return existing;
    const [guest, program, folio] = await Promise.all([
      this.guests.findOne({ where: { id: booking.guestId, ownerId } }),
      this.repo(HotelLoyaltyProgram).findOne({ where: { ownerId, hotelId: booking.hotelId, active: true } }),
      this.repo(LalaGuestFolio).findOne({ where: { bookingId } }),
    ]);
    if (!guest) throw new NotFoundException('Guest not found');
    const passport = (await this.passport({ phone: guest.phone, name: guest.name, email: guest.email ?? '', nationality: guest.nationality ?? '' })).passport;
    const spend = Number(booking.totalAmount) + Number(folio?.foodCharges ?? 0) + Number(folio?.otherCharges ?? 0);
    const hotelPoints = program ? Math.floor((spend / 1000) * Number(program.pointsPerCurrencyUnit)) : 0;
    const lalaPoints = Math.floor(spend / 10_000);
    const stay = await this.ds.transaction(async (tx) => {
      const row = await tx.getRepository(VerifiedStay).save(tx.getRepository(VerifiedStay).create({ bookingId, hotelId: booking.hotelId!, passportId: passport.id, checkIn: dateOnly(booking.checkIn), checkOut: dateOnly(booking.checkOut), eligibleSpend: spend, hotelPointsEarned: hotelPoints, lalaPointsEarned: lalaPoints, reviewEligible: true }));
      if (program) {
        let account = await tx.getRepository(HotelLoyaltyAccount).findOne({ where: { hotelId: booking.hotelId!, passportId: passport.id } });
        account ??= tx.getRepository(HotelLoyaltyAccount).create({ hotelId: booking.hotelId!, passportId: passport.id, points: program.welcomePoints, tier: 'Member', stays: 0, lifetimeSpend: 0 });
        account.points += hotelPoints; account.stays += 1; account.lifetimeSpend = Number(account.lifetimeSpend) + spend;
        const tier = [...program.tiers].sort((a, b) => b.minimumPoints - a.minimumPoints).find((t) => account!.points >= t.minimumPoints);
        if (tier) account.tier = tier.name;
        await tx.getRepository(HotelLoyaltyAccount).save(account);
      }
      let rewards = await tx.getRepository(LalaRewardsAccount).findOne({ where: { passportId: passport.id } });
      rewards ??= tx.getRepository(LalaRewardsAccount).create({ passportId: passport.id, points: 0, tier: 'Explorer', verifiedStays: 0 });
      rewards.points += lalaPoints; rewards.verifiedStays += 1; rewards.tier = rewards.verifiedStays >= 20 ? 'Ambassador' : rewards.verifiedStays >= 5 ? 'Traveller' : 'Explorer';
      await tx.getRepository(LalaRewardsAccount).save(rewards);
      booking.status = 'CHECKED_OUT'; await tx.getRepository(HotelBooking).save(booking);
      if (folio) { folio.status = 'CLOSED'; await tx.getRepository(LalaGuestFolio).save(folio); }
      return row;
    });
    await this.events.emit({ ownerId, eventName: 'lala.stay_completed', aggregateType: 'VerifiedStay', aggregateId: stay.id, payload: { bookingId, hotelId: booking.hotelId, passportId: passport.id } });
    if (hotelPoints) await this.events.emit({ ownerId, eventName: 'hotel.loyalty_earned', aggregateType: 'HotelLoyaltyAccount', payload: { hotelId: booking.hotelId, passportId: passport.id, points: hotelPoints } });
    if (lalaPoints) await this.events.emit({ eventName: 'lala.reward_earned', aggregateType: 'LalaRewardsAccount', payload: { passportId: passport.id, points: lalaPoints } });
    return stay;
  }

  async review(input: { passportToken: string; verifiedStayId: string; rating: number; comment?: string }) {
    const passport = await this.passports.findOne({ where: { qrToken: input.passportToken, active: true } });
    if (!passport) throw new BadRequestException('Valid passport required');
    const stay = await this.repo(VerifiedStay).findOne({ where: { id: input.verifiedStayId, passportId: passport.id, reviewEligible: true } });
    if (!stay) throw new BadRequestException('Only a verified completed stay can be reviewed');
    if (await this.repo(LalaReview).findOne({ where: { verifiedStayId: stay.id } })) throw new ConflictException('This stay was already reviewed');
    const review = await this.repo(LalaReview).save(this.repo(LalaReview).create({ verifiedStayId: stay.id, hotelId: stay.hotelId, passportId: passport.id, rating: Math.max(1, Math.min(5, Math.floor(input.rating))), comment: input.comment?.trim() ?? '', verified: true }));
    const stats = await this.repo(LalaReview).createQueryBuilder('r').select('AVG(r.rating)', 'average').addSelect('COUNT(*)', 'count').where('r.hotelId = :hotelId', { hotelId: stay.hotelId }).getRawOne<{ average: string; count: string }>();
    const profile = await this.profiles.findOne({ where: { hotelId: stay.hotelId } });
    if (profile) { profile.guestRating = Number(stats?.average) || 0; profile.verifiedReviewCount = Number(stats?.count) || 0; await this.profiles.save(profile); }
    stay.reviewEligible = false; await this.repo(VerifiedStay).save(stay); return review;
  }

  async createReverseRequest(input: { passportToken: string; destination: string; checkIn: string; checkOut: string; guests?: number; budget?: number; currency?: string }) {
    const passport = await this.passports.findOne({ where: { qrToken: input.passportToken, active: true } });
    if (!passport) throw new BadRequestException('Valid passport required');
    if (new Date(input.checkOut) <= new Date(input.checkIn)) throw new BadRequestException('Check-out must be after check-in');
    return this.requests.save(this.requests.create({ passportId: passport.id, destination: input.destination, checkIn: input.checkIn, checkOut: input.checkOut, guests: input.guests ?? 1, budget: input.budget ?? 0, currency: input.currency ?? 'TZS', status: 'OPEN' }));
  }

  async openRequests(ownerId: string) {
    const hotelIds = (await this.hotels.find({ where: { ownerId } })).map((h) => h.id);
    const profiles = await this.profiles.find({ where: { ownerId, reverseOffersEnabled: true } });
    if (!profiles.some((p) => hotelIds.includes(p.hotelId))) return [];
    return this.requests.find({ where: { status: 'OPEN' }, order: { createdAt: 'DESC' }, take: 200 });
  }

  async offer(ownerId: string, requestId: string, input: { hotelId: string; roomId: string; totalPrice: number; currency?: string; message?: string; expiresAt: string }) {
    const expiresAt = new Date(input.expiresAt);
    if (!Number.isFinite(Number(input.totalPrice)) || Number(input.totalPrice) <= 0) throw new BadRequestException('Offer price must be greater than zero');
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) throw new BadRequestException('Offer expiry must be in the future');
    const [request, hotel, room] = await Promise.all([this.requests.findOne({ where: { id: requestId, status: 'OPEN' } }), this.hotels.findOne({ where: { id: input.hotelId, ownerId } }), this.rooms.findOne({ where: { id: input.roomId, ownerId, hotelId: input.hotelId } })]);
    if (!request || !hotel || !room) throw new NotFoundException('Request, hotel or room not found');
    if (!(await this.availableRoomIds(hotel.id, request.checkIn, request.checkOut)).some((r) => r.id === room.id)) throw new BadRequestException('Room is unavailable');
    let row = await this.offers.findOne({ where: { requestId, hotelId: hotel.id } });
    row ??= this.offers.create({ ownerId, requestId, hotelId: hotel.id, roomId: room.id, totalPrice: input.totalPrice, currency: input.currency ?? hotel.currency, message: input.message ?? '', expiresAt, status: 'ACTIVE' });
    Object.assign(row, { roomId: room.id, totalPrice: input.totalPrice, currency: input.currency ?? hotel.currency, message: input.message ?? '', expiresAt, status: 'ACTIVE' });
    return this.offers.save(row);
  }

  async requestOffers(passportToken: string, requestId: string) {
    const passport = await this.passports.findOne({ where: { qrToken: passportToken } });
    const request = passport && await this.requests.findOne({ where: { id: requestId, passportId: passport.id } });
    if (!request) throw new NotFoundException('Request not found');
    const offers = await this.offers.find({ where: { requestId, status: 'ACTIVE' }, order: { totalPrice: 'ASC' } });
    return Promise.all(offers.filter((o) => o.expiresAt > new Date()).map(async (o) => ({ ...o, hotel: await this.hotels.findOne({ where: { id: o.hotelId } }), room: await this.rooms.findOne({ where: { id: o.roomId } }) })));
  }

  async createCorporateAccount(input: { name: string; contactName?: string; phone?: string; email?: string; type?: 'CORPORATE' | 'AGENT' }) {
    if (!input.name?.trim() || (!input.phone?.trim() && !input.email?.trim())) throw new BadRequestException('Organisation name and a phone or email are required');
    return this.repo(LalaCorporateAccount).save(this.repo(LalaCorporateAccount).create({ name: input.name.trim(), contactName: input.contactName?.trim() ?? '', phone: normalizePhone(input.phone ?? ''), email: input.email?.trim().toLowerCase() ?? '', type: input.type ?? 'CORPORATE', status: 'ACTIVE' }));
  }

  async createGroupRequest(input: { corporateAccountId?: string; destination: string; checkIn: string; checkOut: string; rooms: number; guests: number }) {
    if (new Date(input.checkOut) <= new Date(input.checkIn) || input.rooms < 1 || input.guests < 1) throw new BadRequestException('Valid dates, rooms and guests are required');
    if (input.corporateAccountId && !await this.repo(LalaCorporateAccount).findOne({ where: { id: input.corporateAccountId, status: 'ACTIVE' } })) throw new BadRequestException('Corporate or agent account not found');
    return this.repo(LalaGroupBookingRequest).save(this.repo(LalaGroupBookingRequest).create({ corporateAccountId: input.corporateAccountId ?? null, destination: input.destination.trim(), checkIn: input.checkIn, checkOut: input.checkOut, rooms: Math.floor(input.rooms), guests: Math.floor(input.guests), status: 'OPEN' }));
  }

  async groupRequests(ownerId: string) {
    const listed = await this.profiles.count({ where: { ownerId, listed: true } });
    return listed ? this.repo(LalaGroupBookingRequest).find({ where: { status: 'OPEN' }, order: { createdAt: 'DESC' }, take: 200 }) : [];
  }
}
