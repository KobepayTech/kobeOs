import { BadRequestException } from '@nestjs/common';
import { finalFailure, verifySubscriptionPayment, validateCheckout, validateSubscriptionPhone, recordVerifiedPayment } from './verified-subscription-payment';
import { AppPaymentReceipt } from './app-payment-receipt.entity';
import { LicenseService } from '../license/license.service';
import { MobileSubscriptionService } from '../mobile-subscription/mobile-subscription.service';
import { AppMarketplaceService } from './app-marketplace.service';
import { OsLicense } from '../license/os-license.entity';
import { MobileSubscription } from '../mobile-subscription/mobile-subscription.entity';
import { AppEntitlement } from './app-entitlement.entity';
import { StoreSettings } from '../store-settings/store-settings.entity';
import { RetailMember } from '../erp/retail-member.entity';

const orderId='PALMPESAV2-test';
const tx='lic_test';
const payment=(extra:object={})=>({order_id:orderId,transaction_id:tx,status:'COMPLETED',amount:2000,currency:'TZS',...extra});
const record={transactionId:tx,palmPesaOrderId:orderId,amountTzs:2000};
const gateway=(p=payment())=>({checkoutPaymentStatus:jest.fn(async()=>p),getOrderStatus:jest.fn(),requestCheckoutPayment:jest.fn(),callbackBase:'https://test.invalid'});

describe('verified PalmPesa subscription contract', ()=>{
  it('uses actual provider status, not a callback status',async()=>{
    const p=gateway(payment({status:'PENDING'}));
    expect((await verifySubscriptionPayment(p as never,record,orderId))?.status).toBe('PENDING');
    expect(p.checkoutPaymentStatus).toHaveBeenCalledWith(orderId);
  });
  it.each([{transaction_id:'other'}, {order_id:'PALMPESAV2-other'}, {currency:'USD'}, {amount:1000}, {amount:null}, {amount:'2000'}])('rejects wrong verified details %p',async extra=>{
    await expect(verifySubscriptionPayment(gateway(payment(extra)) as never,record)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('ignores unmatched callback order',async()=>{
    const p=gateway();
    expect(await verifySubscriptionPayment(p as never,record,'PALMPESAV2-other')).toBeNull();
    expect(p.checkoutPaymentStatus).not.toHaveBeenCalled();
  });
  it('resolves a durable reservation when authenticated provider confirms callback order',async()=>{
    expect((await verifySubscriptionPayment(gateway() as never,{...record,palmPesaOrderId:null},orderId))?.status).toBe('COMPLETED');
  });
  it('legacy orders match exact reference and amount', async()=>{
    const p=gateway();p.getOrderStatus.mockResolvedValue({data:[{order_id:'old',reference:'lic_other',amount:'2000',payment_status:'COMPLETED'}]} as never);
    await expect(verifySubscriptionPayment(p as never,{...record,palmPesaOrderId:'old'})).rejects.toThrow();
    p.getOrderStatus.mockResolvedValue({data:[{order_id:'old',reference:tx,amount:'2000',payment_status:'COMPLETED'}]} as never);
    expect((await verifySubscriptionPayment(p as never,{...record,palmPesaOrderId:'old'}))?.status).toBe('COMPLETED');
  });
  it('rejects initiation with wrong reference',()=>expect(()=>validateCheckout(payment({transaction_id:'other'}),tx,2000)).toThrow());
  it('ambiguous and expired payments cannot trigger another charge automatically',()=>{
    expect(finalFailure('AMBIGUOUS')).toBe(false); expect(finalFailure('EXPIRED')).toBe(false);expect(finalFailure('REJECTED')).toBe(true);
  });
  it.each(['0712345678','255712345678','+255 712 345 678'])('validates supported phone format %s', number=>expect(()=>validateSubscriptionPhone(number)).not.toThrow());
  it.each(['111111111','+123456789','not a number'])('rejects invalid phone %s',number=>expect(()=>validateSubscriptionPhone(number)).toThrow());
});

function fixture(entity: any, row: any, p: ReturnType<typeof gateway>) {
  let receipt:any=null;
  const repo:any={findOneBy:jest.fn(async()=>row),findOne:jest.fn(async(opts)=>Object.entries(opts.where).every(([k,v])=>row[k]===v) ? row : null),save:jest.fn(async v=>v),update:jest.fn(async(_id,v)=>Object.assign(row,v))};
  const receipts:any={existsBy:jest.fn(async()=>!!receipt),findOneBy:jest.fn(async()=>receipt),createQueryBuilder:jest.fn(()=>({insert:()=>({values:(r:any)=>({orIgnore:()=>({execute:async()=>{receipt??=r;}})})})}))};
  const shop={id:'shop-1',ownerId:'user-1'};
  const manager:any={query:jest.fn(),getRepository:(e:any)=>e===AppPaymentReceipt?receipts:e===entity?repo:e===StoreSettings?{find:async()=>[shop]}:e===RetailMember?{findOneBy:async()=>null}:null};
  let queue=Promise.resolve();
  manager.transaction=(fn:any)=> {const next=queue.then(()=>fn(manager));queue=next.catch(()=>{});return next;};
  repo.manager=manager;
  return {repo,p,receipt:()=>receipt,manager};
}
describe('subscription services settle verified receipts and access together',()=>{
  it('license duplicate notifications grant one period, one receipt',async()=>{
    const row:any={...record,id:'id',userId:'user-1',plan:'trial',status:'pending',createdAt:new Date()};
    const f=fixture(OsLicense,row,gateway());
    const service=new LicenseService(f.repo,f.p as never,{get:()=> 'test-signing-secret'} as never);
    await Promise.all([service.reconcileByReference(tx,orderId),service.reconcileByReference(tx,orderId)]);
    expect(row.status).toBe('active');
    expect(row.expiresAt.getTime()-Date.now()).toBeGreaterThan(29*86400000);
    expect(f.receipt()).toMatchObject({transactionId:tx,amount:2000,appId:'kobeos-license'});
    expect(f.repo.save).toHaveBeenCalledTimes(1);
  });
  it('retries a lost checkout response with the reserved transaction rather than requesting a new payment',async()=>{
    const row:any={...record,id:'id',userId:'user-1',plan:'trial',status:'pending',palmPesaOrderId:null};
    const p=gateway(payment({status:'PENDING'}));
    p.requestCheckoutPayment.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(payment({status:'INITIATING'}) as never);
    const f=fixture(OsLicense,row,p);
    const service=new LicenseService(f.repo,f.p as never,{get:()=> 'test-signing-secret'} as never);
    const dto={plan:'trial' as const,msisdn:'0712345678'};
    await expect(service.initiate('user-1',dto)).rejects.toThrow('response lost');
    const result=await service.initiate('user-1',dto);
    expect(result.transactionId).toBe(tx);
    expect(p.requestCheckoutPayment.mock.calls.map((args:any)=>args[0].transactionId)).toEqual([tx,tx]);
    expect(row.status).toBe('pending');expect(f.receipt()).toBeNull();
  });
  it('forged completed callback cannot activate a pending license',async()=>{
    const row:any={...record,id:'id',userId:'user-1',plan:'trial',status:'pending'};
    const f=fixture(OsLicense,row,gateway(payment({status:'PENDING'})));
    const service=new LicenseService(f.repo,f.p as never,{get:()=> 'test-signing-secret'} as never);
    await service.handleCallback({reference:tx,order_id:orderId,payment_status:'COMPLETED'});
    expect(row.status).toBe('pending');expect(f.receipt()).toBeNull();
  });
  it('mobile renewal adds to remaining access once and blocks unrelated user',async()=>{
    const tx='msub_test';
    const existing=new Date(Date.now()+5*86400000);
    const row:any={...record,transactionId:tx,id:'id',slug:'shop',status:'pending',currentPeriodEndsAt:existing,moduleEntitlements:{}};
    const f=fixture(MobileSubscription,row,gateway(payment({transaction_id:tx})));
    const service=new MobileSubscriptionService(f.repo,f.p as never);
    await expect(service.assertAccess('shop','other')).rejects.toThrow();
    await Promise.all([service.reconcileByReference(tx,orderId),service.reconcileByReference(tx,orderId)]);
    expect(row.currentPeriodEndsAt.getTime()).toBe(existing.getTime()+30*86400000);
    expect(f.receipt()).toMatchObject({appId:'mobile-workspace',transactionId:tx});
    expect(f.repo.save).toHaveBeenCalledTimes(1);
  });
  it('mobile optional module receipt does not change base expiry',async()=>{
    const tx='msub_module';
    const existing=new Date(Date.now()+5*86400000);
    const row:any={...record,transactionId:tx,id:'id',slug:'shop',status:'pending',currentPeriodEndsAt:existing,moduleEntitlements:{},pendingModuleId:'hotel',amountTzs:50000};
    const f=fixture(MobileSubscription,row,gateway(payment({transaction_id:tx,amount:50000})));
    const service=new MobileSubscriptionService(f.repo,f.p as never);
    await service.reconcileByReference(tx,orderId);
    expect(row.currentPeriodEndsAt).toEqual(existing);
    expect(Date.parse(row.moduleEntitlements.hotel)-Date.now()).toBeGreaterThan(29*86400000);
    expect(f.receipt()).toMatchObject({appId:'mobile-hotel',amount:50000});
  });
  it('marketplace legacy callback does not trust claimed completion',async()=>{
    const tx='appsub_test';
    const row:any={...record,id:'id',transactionId:tx,appId:'app',status:'pending',provider:'palmpesa',palmPesaOrderId:'old'};
    const p=gateway();p.getOrderStatus.mockResolvedValue({data:[{order_id:'old',reference:tx,amount:'2000',payment_status:'PENDING'}]} as never);
    const f=fixture(AppEntitlement,row,p);
    const service=new AppMarketplaceService(f.repo,f.p as never,{} as never);
    await service.handlePalmPesaCallback({reference:tx,order_id:'old',payment_status:'COMPLETED'});
    expect(row.status).toBe('pending');expect(f.receipt()).toBeNull();
  });
  it('marketplace v2 duplicate callback keeps prior paid time and records once',async()=>{
    const tx='appsub_paid';
    const existing=new Date(Date.now()+4*86400000);
    const row:any={...record,id:'id',transactionId:tx,appId:'app',status:'pending',provider:'palmpesa',currentPeriodEndsAt:existing};
    const f=fixture(AppEntitlement,row,gateway(payment({transaction_id:tx})));
    const service=new AppMarketplaceService(f.repo,f.p as never,{} as never);
    await Promise.all([service.reconcilePalmPesaCallback(tx,orderId),service.reconcilePalmPesaCallback(tx,orderId)]);
    expect(row.currentPeriodEndsAt.getTime()).toBe(existing.getTime()+30*86400000);
    expect(f.receipt()).toMatchObject({appId:'app',transactionId:tx});expect(f.repo.save).toHaveBeenCalledTimes(1);
  });
});
