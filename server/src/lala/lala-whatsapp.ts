import {
  Controller, ForbiddenException, Get, Headers, HttpCode, Injectable, Post, Query, Req,
  RawBodyRequest, ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { Public } from '../common/public.decorator';
import { isOptOut } from '../whatsapp/whatsapp.parser';
import { LalaWhatsAppOnboarding } from './lala-whatsapp-onboarding';
import { LalaService } from './lala.service';

type Row = { id: string; title: string; description: string };
type Search = { destination: string; checkIn: string; checkOut: string; guests: number };
type Quote = Pick<Search, 'checkIn' | 'checkOut' | 'guests'> & {
  hotelId: string; roomId: string; rate: number; currency: string; expires: number;
};
type Message = { from?: string; from_user_id?: string; type?: string; text?: { body?: string }; contacts?: Array<{ origin?: string; phones?: Array<{ wa_id?: string }> }>; interactive?: {
  list_reply?: { id?: string }; button_reply?: { id?: string };
} };
type Callback = { object?: string; entry?: Array<{ id?: string; changes?: Array<{ field?: string; value?: {
  messaging_product?: string; metadata?: { phone_number_id?: string };
  contacts?: Array<{ wa_id?: string; user_id?: string; profile?: { name?: string } }>; messages?: Message[];
} }> }> };
type BotConfig = {
  numberId: string; access: string; version: string; allowed: Set<string>;
  hotels: Set<string>; live: boolean; quoteSecret: string;
};
const day = 86_400_000;
const phoneNumber = /^[1-9]\d{9,14}$/;
const businessUserId = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const equal = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
const date = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN;
};
const help = 'Lala booking. To find rooms, send:\nBOOK Dar es Salaam | YYYY-MM-DD | YYYY-MM-DD | 2\nUse check-in, check-out and number of guests. No payment is collected in this chat.';

@Injectable()
export class LalaWhatsAppService {
  constructor(private readonly lala: LalaService, private readonly onboarding: LalaWhatsAppOnboarding) {}

  private config() {
    const {
      LALA_WA_PILOT, LALA_WA_LIVE, LALA_CLOUD_BOOKING_ENABLED, LALA_WA_PHONE_NUMBER_ID: numberId,
      LALA_WA_ACCESS_TOKEN: access, LALA_WA_APP_SECRET: appSecret,
      LALA_WA_VERIFY_TOKEN: verify, LALA_WA_QUOTE_SECRET: quoteSecret,
      LALA_WA_GRAPH_VERSION: version, LALA_WA_TEST_PHONE_NUMBERS: phones, LALA_WA_TEST_HOTEL_ID: hotelId, LALA_WA_LIVE_HOTEL_IDS: liveHotels,
    } = process.env;
    const allowed = new Set((phones ?? '').split(',').map(p => p.trim()).filter(p => /^[1-9]\d{9,14}$/.test(p)));
    const live = LALA_WA_LIVE === 'true';
    const pilot = LALA_WA_PILOT === 'true';
    const hotels = new Set((live ? (liveHotels ?? '').split(',') : [hotelId ?? ''])
      .map(value => value.trim().toLowerCase()).filter(Boolean));
    if (pilot === live || LALA_CLOUD_BOOKING_ENABLED !== 'true' ||
        !numberId || !/^\d+$/.test(numberId) || !access || !appSecret ||
        !verify || verify.length < 24 || !quoteSecret || quoteSecret.length < 32 ||
        !version || !/^v\d+\.\d+$/.test(version) || (!live && !allowed.size) || !hotels.size || [...hotels].some(id => !uuid.test(id))) {
      throw new ServiceUnavailableException('Lala WhatsApp is not configured');
    }
    return { numberId, access, appSecret, verify, quoteSecret, version, allowed, hotels, live };
  }

  verify(mode = '', token = '', challenge = '', expected = this.config().verify) {
    if (mode !== 'subscribe' || !equal(token, expected) || !/^\d{1,64}$/.test(challenge)) {
      throw new ForbiddenException();
    }
    return challenge;
  }

  private seal(quote: Quote, from: string, secret: string) {
    const body = [quote.hotelId, quote.roomId, quote.checkIn, quote.checkOut, quote.guests,
      quote.rate, quote.currency, quote.expires].join('|');
    return `${body}.${createHmac('sha256', secret).update(`${from}:${body}`).digest('base64url')}`;
  }

  private open(value: string, from: string, secret: string): Quote | undefined {
    const dot = value.lastIndexOf('.');
    if (dot < 0 || value.length > 195) return;
    const body = value.slice(0, dot);
    const expected = createHmac('sha256', secret).update(`${from}:${body}`).digest('base64url');
    if (!equal(value.slice(dot + 1), expected)) return;
    const [hotelId, roomId, checkIn, checkOut, guests, rate, currency, expires] = body.split('|');
    if (!(Number(expires) * 1000 > Date.now()) || !uuid.test(hotelId) || !uuid.test(roomId)) return;
    return { hotelId, roomId, checkIn, checkOut, guests: Number(guests), rate: Number(rate), currency, expires: Number(expires) };
  }

  async receive(raw: Buffer | undefined, signature = '') {
    const config = this.config();
    return this.receiveRouted(raw, signature, config.appSecret, async (numberId) =>
      numberId === config.numberId ? config : null);
  }

  async verifyEmbedded(mode: string, token: string, challenge: string) {
    const config = await this.onboarding.requireConfig();
    return this.verify(mode, token, challenge, config.verify);
  }

  async receiveEmbedded(raw: Buffer | undefined, signature = '') {
    const app = await this.onboarding.requireConfig();
    return this.receiveRouted(raw, signature, app.appSecret, async (numberId, wabaId) => {
      const connection = await this.onboarding.route(wabaId, numberId, app.key);
      return connection ? { numberId, access: connection.access, version: app.version, allowed: new Set(),
        hotels: new Set([connection.hotelId]), live: true, quoteSecret: app.quoteSecret } : null;
    });
  }

  private async receiveRouted(
    raw: Buffer | undefined, signature: string, appSecret: string,
    resolve: (numberId: string, wabaId: string) => Promise<BotConfig | null>,
  ) {
    if (!raw || !equal(signature, `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}`)) {
      throw new ForbiddenException();
    }
    const body = JSON.parse(raw.toString('utf8')) as Callback;
    if (body?.object !== 'whatsapp_business_account') return { ok: true };
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const payload = change.value;
        const numberId = payload?.metadata?.phone_number_id;
        if (change.field !== 'messages' || payload?.messaging_product !== 'whatsapp' || !numberId ||
            !payload.messages?.length) continue;
        const config = await resolve(numberId, entry.id ?? '');
        if (!config) continue;
        for (const message of payload.messages) {
          const phone = phoneNumber.test(message.from ?? '') ? message.from : undefined;
          const userId = businessUserId.test(message.from_user_id ?? '') ? message.from_user_id : undefined;
          if ((!phone && !userId) || (!config.live && (!phone || !config.allowed.has(phone)))) continue;
          if (isOptOut(message.text?.body ?? '')) continue;
          const name = payload.contacts?.find(c => (userId && c.user_id === userId) || (phone && c.wa_id === phone))?.profile?.name || 'WhatsApp guest';
          // Do not trust a typed phone number or a manually shared contact card.
          // Meta's contact book supplies the phone in subsequent callbacks after
          // the guest uses the native request_contact_info button.
          const sharedOwnPhone = message.type === 'contacts' &&
            message.contacts?.some(c => c.origin === 'contact_request' && c.phones?.some(p => phoneNumber.test(p.wa_id ?? '')));
          const response = sharedOwnPhone ? this.text('Thanks. Send a new BOOK search to continue.')
            : !phone && userId && (message.type === 'text' || message.type === 'interactive') ? {
              type: 'interactive', interactive: {
                type: 'request_contact_info',
                body: { text: 'Share your WhatsApp number so the hotel can contact you about your reservation.' },
                action: { name: 'request_contact_info' },
              },
            }
            : phone ? await this.handle(message, phone, userId ?? phone, name, config) : undefined;
          if (response) {
            const reply = await fetch(`https://graph.facebook.com/${config.version}/${config.numberId}/messages`, {
              method: 'POST', signal: AbortSignal.timeout(8000),
              headers: { Authorization: `Bearer ${config.access}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...(userId ? { recipient: userId } : { to: phone }), ...response }),
            });
            if (!reply.ok) throw new ServiceUnavailableException('WhatsApp reply was not delivered');
          }
        }
      }
    }
    return { ok: true };
  }

  private text(body: string) { return { type: 'text', text: { body } }; }

  private async handle(message: Message, from: string, senderId: string, name: string, config: BotConfig) {
    const body = message.text?.body?.trim() ?? '';
    const label = config.live ? '' : 'Test ';
    const quoteScope = `${config.live ? 'live' : 'test'}:${config.numberId}:${senderId}:${from}`;
    const instructions = config.live ? help : help.replace('Lala booking', 'Lala test booking');
    const selected = message.interactive?.list_reply?.id;
    const confirmed = message.interactive?.button_reply?.id;
    if (message.type === 'interactive' && (selected || confirmed)) {
      const action = selected || confirmed || '';
      if (selected ? !action.startsWith('pick:') : !action.startsWith('book:')) return;
      const token = action.slice(5);
      const quote = this.open(token, quoteScope, config.quoteSecret);
      if (!quote || !config.hotels.has(quote.hotelId)) return this.text('That offer expired. Send a new BOOK search.');
      const nights = (date(quote.checkOut) - date(quote.checkIn)) / day;
      if (selected) return {
        type: 'interactive', interactive: {
          type: 'button',
          body: { text: `${label}Reservation: ${quote.checkIn} to ${quote.checkOut}, ${quote.guests} guest(s). Total: ${quote.currency} ${quote.rate * nights}. Pay at the hotel; no payment in WhatsApp.` },
          action: { buttons: [{ type: 'reply', reply: { id: `book:${token}`, title: 'Confirm reservation' } }] },
        },
      };
      try {
        // Use the signed action as a durable booking identity: even a delayed
        // duplicate after cancellation must not create a new reservation.
        const id = createHash('sha256').update(`lala-wa:${quoteScope}:${token}`).digest('hex');
        const bookingId = `${id.slice(0, 8)}-${id.slice(8, 12)}-8${id.slice(13, 16)}-a${id.slice(17, 20)}-${id.slice(20, 32)}`;
        const { booking, hotel } = await this.lala.bookFromVerifiedWhatsApp({ phone: `+${from}`, name }, { ...quote, bookingId });
        const status = booking.status === 'PENDING' ? 'request sent; awaiting hotel approval'
          : booking.status === 'CONFIRMED' ? 'reservation confirmed'
          : `reservation status: ${booking.status.toLowerCase().replaceAll('_', ' ')}`;
        return this.text(`${config.live ? status[0].toUpperCase() + status.slice(1) : label + status}: ${hotel}. Reference: ${booking.id}. No payment taken.`);
      } catch (error) {
        const status = (error as { getStatus?: () => number }).getStatus?.();
        if (status === 400 || status === 404 || status === 409) {
          return this.text('That room or rate is no longer available. Send a new BOOK search.');
        }
        throw error;
      }
    }
    if (message.type !== 'text' || !body) return;
    const match = /^BOOK\s+([^|]{1,80})\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([1-8])$/i.exec(body);
    if (!match) return this.text(instructions);
    const [, destination, checkIn, checkOut, guestCount] = match;
    const nights = (date(checkOut) - date(checkIn)) / day;
    if (!destination.trim() || !Number.isInteger(nights) || nights < 1 || nights > 30 ||
        date(checkIn) < date(new Date().toISOString().slice(0, 10))) return this.text(instructions);
    const search = { destination: destination.trim(), checkIn, checkOut, guests: guestCount };
    const hotels = await this.lala.search(search);
    const rows: Row[] = [];
    for (const { hotel, availableRooms } of hotels) {
      const hotelId = String(hotel.id).toLowerCase();
      if (!config.hotels.has(hotelId)) continue;
      for (const room of availableRooms.slice(0, 3)) {
        if (rows.length >= 8) break;
        const rate = Number(room.rate);
        const currency = String(room.currency);
        const roomId = String(room.id);
        if (!uuid.test(roomId) || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate < 0) continue;
        const token = this.seal({ hotelId, roomId, checkIn, checkOut, guests: Number(guestCount), rate,
          currency, expires: Math.floor(Date.now() / 1000) + 600 }, quoteScope, config.quoteSecret);
        rows.push({
          id: `pick:${token}`, title: String(config.live ? hotel.name : room.type || hotel.name).slice(0, 24),
          description: `${currency} ${rate * nights} total · ${String(room.type).slice(0, 18)} · ${room.bookingMode === 'instant' ? 'Instant' : 'Hotel approval'}`.slice(0, 72),
        });
      }
    }
    if (!rows.length) return this.text(config.live ? 'No rooms match those dates. Try another BOOK search.' : 'No test rooms match those dates. Try another BOOK search.');
    return {
      type: 'interactive', interactive: {
        type: 'list', body: { text: config.live ? 'Choose a Lala room. No payment is taken here.' : 'Choose a Lala test room. No payment is taken here.' },
        action: { button: 'See rooms', sections: [{ title: config.live ? 'Available rooms' : 'Available test rooms', rows }] },
      },
    };
  }
}

@Public()
@Controller('lala-whatsapp/webhook')
export class LalaWhatsAppController {
  constructor(private readonly pilot: LalaWhatsAppService) {}

  @Get()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    return this.pilot.verify(mode, token, challenge);
  }

  @Get('embedded')
  verifyEmbedded(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    return this.pilot.verifyEmbedded(mode, token, challenge);
  }

  @Post('embedded')
  @HttpCode(200)
  receiveEmbedded(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    return this.pilot.receiveEmbedded(req.rawBody, signature);
  }

  @Post()
  @HttpCode(200)
  receive(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    return this.pilot.receive(req.rawBody, signature);
  }
}
