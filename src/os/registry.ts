import { manifest as kobe_home } from '@/apps/kobe-home/manifest';
import { installedApps } from './module-installer';
import { manifest as file_manager } from '@/apps/file-manager/manifest';
import { manifest as terminal } from '@/apps/terminal/manifest';
import { manifest as settings } from '@/apps/settings/manifest';
import { manifest as subscriptions } from '@/apps/subscriptions/manifest';
import { manifest as system_settings } from '@/apps/system-settings/manifest';
import { manifest as calculator } from '@/apps/calculator/manifest';
import { manifest as text_editor } from '@/apps/text-editor/manifest';
import { manifest as notepad } from '@/apps/notepad/manifest';
import { manifest as calendar } from '@/apps/calendar/manifest';
import { manifest as clock } from '@/apps/clock/manifest';
import { manifest as task_manager } from '@/apps/task-manager/manifest';
import { manifest as package_manager } from '@/apps/package-manager/manifest';
import { manifest as app_store } from '@/apps/app-store/manifest';
import { manifest as backup_restore } from '@/apps/backup-restore/manifest';
import { manifest as tasks } from '@/apps/tasks/manifest';
import { manifest as notes } from '@/apps/notes/manifest';
import { manifest as spreadsheet } from '@/apps/spreadsheet/manifest';
import { manifest as presentation } from '@/apps/presentation/manifest';
import { manifest as draw } from '@/apps/draw/manifest';
import { manifest as kanban } from '@/apps/kanban/manifest';
import { manifest as password_manager } from '@/apps/password-manager/manifest';
import { manifest as media_player } from '@/apps/media-player/manifest';
import { manifest as image_viewer } from '@/apps/image-viewer/manifest';
import { manifest as music_studio } from '@/apps/music-studio/manifest';
import { manifest as camera } from '@/apps/camera/manifest';
import { manifest as screen_recorder } from '@/apps/screen-recorder/manifest';
import { manifest as browser } from '@/apps/browser/manifest';
import { manifest as email } from '@/apps/email/manifest';
import { manifest as chat } from '@/apps/chat/manifest';
import { manifest as contacts } from '@/apps/contacts/manifest';
import { manifest as video_conference } from '@/apps/video-conference/manifest';
import { manifest as code_ide } from '@/apps/code-ide/manifest';
import { manifest as database_manager } from '@/apps/database-manager/manifest';
import { manifest as api_tester } from '@/apps/api-tester/manifest';
import { manifest as git_client } from '@/apps/git-client/manifest';
import { manifest as regex_tester } from '@/apps/regex-tester/manifest';
import { manifest as json_formatter } from '@/apps/json-formatter/manifest';
import { manifest as color_picker } from '@/apps/color-picker/manifest';
import { manifest as markdown_preview } from '@/apps/markdown-preview/manifest';
import { manifest as snake } from '@/apps/snake/manifest';
import { manifest as tetris } from '@/apps/tetris/manifest';
import { manifest as chess } from '@/apps/chess/manifest';
import { manifest as solitaire } from '@/apps/solitaire/manifest';
import { manifest as erp_dashboard } from '@/apps/erp-dashboard/manifest';
import { manifest as erp_pos } from '@/apps/erp-pos/manifest';
import { manifest as erp_messaging } from '@/apps/erp-messaging/manifest';
import { manifest as erp_store } from '@/apps/erp-store/manifest';
import { manifest as erp_warehouse } from '@/apps/erp-warehouse/manifest';
import { manifest as erp_warehouse_ops } from '@/apps/erp-warehouse-ops/manifest';
import { manifest as erp_kobepay_inbox } from '@/apps/erp-kobepay-inbox/manifest';
import { manifest as erp_accounting } from '@/apps/erp-accounting/manifest';
import { manifest as erp_reports } from '@/apps/erp-reports/manifest';
import { manifest as erp_summary } from '@/apps/erp-summary/manifest';
import { manifest as erp_eod } from '@/apps/erp-eod/manifest';
import { manifest as erp_admin } from '@/apps/erp-admin/manifest';
import { manifest as erp_sourcing } from '@/apps/erp-sourcing/manifest';
import { manifest as erp_shipments } from '@/apps/erp-shipments/manifest';
import { manifest as erp_loyalty } from '@/apps/erp-loyalty/manifest';
import { manifest as erp_rider } from '@/apps/erp-rider/manifest';
import { manifest as property } from '@/apps/property/manifest';
import { manifest as posys } from '@/apps/posys/manifest';
import { manifest as property_payments } from '@/apps/property-payments/manifest';
import { manifest as media_inbox } from '@/apps/media-inbox/manifest';
import { manifest as cargo } from '@/apps/cargo/manifest';
import { manifest as cargo_welcome } from '@/apps/cargo-welcome/manifest';
import { manifest as cargo_sender } from '@/apps/cargo-sender/manifest';
import { manifest as cargo_owner } from '@/apps/cargo-owner/manifest';
import { manifest as cargo_driver } from '@/apps/cargo-driver/manifest';
import { manifest as cargo_receiver } from '@/apps/cargo-receiver/manifest';
import { manifest as cargo_company } from '@/apps/cargo-company/manifest';
import { manifest as cargo_consolidation } from '@/apps/cargo-consolidation/manifest';
import { manifest as cargo_tz } from '@/apps/cargo-tz/manifest';
import { manifest as kobe_print } from '@/apps/kobe-print/manifest';
import { manifest as creator } from '@/apps/creator/manifest';
import { manifest as kobe_models } from '@/apps/kobe-models/manifest';
import { manifest as kobe_sports } from '@/apps/kobe-sports/manifest';
import { manifest as kobe_hotel } from '@/apps/kobe-hotel/manifest';
import { manifest as kobe_assistant } from '@/apps/kobe-assistant/manifest';
import { manifest as kobe_agents } from '@/apps/kobe-agents/manifest';
import { manifest as kobe_pay } from '@/apps/kobe-pay/manifest';
import { manifest as china_cashier } from '@/apps/china-cashier/manifest';
import { manifest as live_sales } from '@/apps/live-sales/manifest';
import { manifest as cargo_tz_ops } from '@/apps/cargo-tz-ops/manifest';
import { manifest as kobe_coach } from '@/apps/kobe-coach/manifest';
import { manifest as kobe_studio } from '@/apps/kobe-studio/manifest';
import { manifest as kobetech_admin } from '@/apps/kobetech-admin/manifest';
import { manifest as kobetech_devops } from '@/apps/kobetech-devops/manifest';
import { manifest as erp_credit } from '@/apps/erp-credit/manifest';
import { manifest as erp_discounts } from '@/apps/erp-discounts/manifest';
import { manifest as erp_shop } from '@/apps/erp-shop/manifest';
import { manifest as erp_store_editor } from '@/apps/erp-store-editor/manifest';
import { manifest as kobepay_pro } from '@/apps/kobepay-pro/manifest';
import { manifest as kobe_transit } from '@/apps/kobe-transit/manifest';
import { manifest as kobe_accountant } from '@/apps/kobe-accountant/manifest';
import { manifest as kobe_commerce } from '@/apps/kobe-commerce/manifest';

/** Every module compiled into this KobeOS build. */
export const appCatalogue = [
  kobe_home,
  file_manager, terminal, settings, subscriptions, system_settings, calculator, text_editor, notepad,
  calendar, clock, task_manager, package_manager, app_store, backup_restore, tasks, notes,
  spreadsheet, presentation, draw, kanban, password_manager, media_player,
  image_viewer, music_studio, camera, screen_recorder, browser, email, chat,
  contacts, video_conference, code_ide, database_manager, api_tester, git_client,
  regex_tester, json_formatter, color_picker, markdown_preview, snake, tetris,
  chess, solitaire, erp_dashboard, erp_pos, erp_messaging, erp_store,
  erp_warehouse, erp_warehouse_ops, erp_kobepay_inbox, erp_accounting,
  erp_reports, erp_summary, erp_eod, erp_admin, erp_sourcing, erp_shipments,
  erp_loyalty, erp_rider, property, posys, property_payments, media_inbox, cargo,
  cargo_welcome, cargo_sender, cargo_owner, cargo_driver, cargo_receiver, cargo_company,
  cargo_consolidation, cargo_tz, kobe_print, creator, kobe_models, kobe_sports,
  kobe_hotel, kobe_assistant, kobe_agents, kobe_pay, china_cashier, live_sales,
  cargo_tz_ops, kobe_coach, kobe_studio, kobetech_admin, kobetech_devops,
  erp_credit, erp_discounts, erp_shop, erp_store_editor, kobepay_pro, kobe_transit, kobe_accountant, kobe_commerce,
];

/** Modules currently enabled for the launcher and window manager. */
export const appRegistry = installedApps(appCatalogue);

/** Recalculate after install/disable/uninstall without reloading KobeOS. */
export function getInstalledAppRegistry() {
  return installedApps(appCatalogue);
}
