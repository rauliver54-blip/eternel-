import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const ADMIN_IDS = new Set(
  (Deno.env.get("TELEGRAM_ADMIN_IDS") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^\d+$/.test(value)),
);

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
  }[char] ?? char));
}

async function telegram(method: string, payload: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    console.error("Telegram API error", method, result?.error_code ?? response.status);
    throw new Error("telegram_api_error");
  }
  return result.result;
}

function mainKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "Бронирования", callback_data: "bookings:0" }],
      [{ text: "Столики", callback_data: "tables" }],
      [{ text: "Статистика", callback_data: "stats" }],
      [{ text: "Настройки", callback_data: "settings" }],
    ],
  };
}

async function sendMenu(chatId: number, messageId?: number) {
  const payload = {
    chat_id: chatId,
    text: "<b>ÉTERNEL — управление рестораном</b>\nВыберите раздел:",
    parse_mode: "HTML",
    reply_markup: mainKeyboard(),
  };
  if (messageId) {
    await telegram("editMessageText", { ...payload, message_id: messageId });
  } else {
    await telegram("sendMessage", payload);
  }
}

async function showBookings(chatId: number, offset = 0, messageId?: number) {
  const { data: rows, error } = await supabase
    .from("bookings")
    .select("id,booking_code,guest_id,table_id,starts_at,duration_minutes,total_amount,status,attendance_status,payment_status")
    .order("starts_at", { ascending: true })
    .range(offset, offset + 9);
  if (error) throw error;

  const guestIds = [...new Set((rows ?? []).map((row: any) => row.guest_id))];
  const tableIds = [...new Set((rows ?? []).map((row: any) => row.table_id))];

  const [{ data: guests }, { data: tables }] = await Promise.all([
    guestIds.length ? supabase.from("guests").select("id,full_name,phone").in("id", guestIds) : Promise.resolve({ data: [] } as any),
    tableIds.length ? supabase.from("restaurant_tables").select("id,name").in("id", tableIds) : Promise.resolve({ data: [] } as any),
  ]);
  const guestMap = new Map((guests ?? []).map((item: any) => [item.id, item]));
  const tableMap = new Map((tables ?? []).map((item: any) => [item.id, item]));

  const lines = (rows ?? []).map((row: any) => {
    const guest: any = guestMap.get(row.guest_id);
    const table: any = tableMap.get(row.table_id);
    const date = new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit",
      year: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(row.starts_at));
    const attendance = row.attendance_status === "visited" ? "Посещение отмечено" :
      row.attendance_status === "no_show" ? "Неявка отмечена" : "Ожидает отметки";
    return `<b>${escapeHtml(row.booking_code)}</b> · ${escapeHtml(table?.name ?? "Столик")}\n${escapeHtml(date)} · ${row.duration_minutes} мин.\nГость: ${escapeHtml(guest?.full_name ?? "—")} · ${escapeHtml(guest?.phone ?? "—")}\nСумма: ${Number(row.total_amount).toLocaleString("ru-RU")} ₽ · ${escapeHtml(row.status)}\n${attendance}`;
  });

  const keyboard: any[] = [];
  for (const row of rows ?? []) {
    if (row.status === "confirmed" && row.attendance_status === "not_marked") {
      keyboard.push([
        { text: `✓ ${row.booking_code}`, callback_data: `visit:${row.id}` },
        { text: "Неявка", callback_data: `noshow:${row.id}` },
      ]);
    }
  }
  const nav: any[] = [];
  if (offset > 0) nav.push({ text: "← Назад", callback_data: `bookings:${Math.max(0, offset - 10)}` });
  if ((rows ?? []).length === 10) nav.push({ text: "Далее →", callback_data: `bookings:${offset + 10}` });
  if (nav.length) keyboard.push(nav);
  keyboard.push([{ text: "Главное меню", callback_data: "home" }]);

  const text = lines.length
    ? `<b>Бронирования</b> · ${offset + 1}–${offset + lines.length}\n\n${lines.join("\n\n────────────\n\n")}`
    : "<b>Бронирования</b>\nПока бронирований нет.";
  const payload = { chat_id: chatId, text, parse_mode: "HTML", reply_markup: { inline_keyboard: keyboard } };
  if (messageId) await telegram("editMessageText", { ...payload, message_id: messageId });
  else await telegram("sendMessage", payload);
}

async function showTables(chatId: number, messageId?: number) {
  const { data, error } = await supabase
    .from("restaurant_tables")
    .select("id,name,base_hourly_price,is_active,is_public,sort_order")
    .order("sort_order", { ascending: true });
  if (error) throw error;
  const keyboard = (data ?? []).map((table: any) => [{
    text: `${table.name} · ${Number(table.base_hourly_price).toLocaleString("ru-RU")} ₽/ч`,
    callback_data: `table:${table.id}`,
  }]);
  keyboard.push([{ text: "Главное меню", callback_data: "home" }]);
  const payload = {
    chat_id: chatId,
    text: "<b>Управление столиками</b>\\nВыберите столик для редактирования:",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: keyboard },
  };
  if (messageId) await telegram("editMessageText", { ...payload, message_id: messageId });
  else await telegram("sendMessage", payload);
}

async function setTableSession(userId: string, state: string, tableId: string) {
  const { error } = await supabase.from("telegram_admin_sessions").upsert({
    telegram_user_id: Number(userId), state, payload: { table_id: tableId },
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  }, { onConflict: "telegram_user_id" });
  if (error) throw error;
}
async function setPhotoSession(userId: string, tableId: string) {
  const { error } = await supabase.from("telegram_admin_sessions").upsert({
    telegram_user_id: Number(userId),
    state: "table_photos",
    payload: { table_id: tableId },
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }, { onConflict: "telegram_user_id" });
  if (error) throw error;
}

async function finishPhotoSession(userId: string) {
  const { error } = await supabase.from("telegram_admin_sessions")
    .delete().eq("telegram_user_id", Number(userId));
  if (error) throw error;
}

async function saveTablePhoto(userId: string, chatId: number, message: any) {
  const { data: session, error: sessionError } = await supabase.from("telegram_admin_sessions")
    .select("state,payload,expires_at")
    .eq("telegram_user_id", Number(userId)).maybeSingle();
  if (sessionError) throw sessionError;
  if (!session || session.state !== "table_photos" || new Date(session.expires_at).getTime() < Date.now()) return false;

  const tableId = String(session.payload?.table_id ?? "");
  if (!tableId) return false;
  const photos = Array.isArray(message.photo) ? message.photo : [];
  if (!photos.length) return false;
  const photo = photos.reduce((best: any, item: any) =>
    Number(item.file_size ?? 0) > Number(best.file_size ?? 0) ? item : best, photos[0]);
  if (Number(photo.file_size ?? 0) > 15 * 1024 * 1024) {
    await telegram("sendMessage", { chat_id: chatId, text: "Файл больше 15 МБ. Отправьте фотографию меньшего размера." });
    return true;
  }

  const file = await telegram("getFile", { file_id: photo.file_id });
  const filePath = String(file?.file_path ?? "");
  if (!filePath || !/^photos\//.test(filePath)) throw new Error("telegram_photo_path_invalid");
  const ext = (filePath.split(".").pop() ?? "jpg").toLowerCase();
  const contentType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  const download = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${filePath}`);
  if (!download.ok) throw new Error("telegram_photo_download_failed");
  const bytes = new Uint8Array(await download.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > 15 * 1024 * 1024) {
    await telegram("sendMessage", { chat_id: chatId, text: "Не удалось принять фото: допустимый размер — до 15 МБ." });
    return true;
  }

  const { count, error: countError } = await supabase.from("table_photos")
    .select("id", { count: "exact", head: true }).eq("table_id", tableId);
  if (countError) throw countError;
  const order = count ?? 0;
  const storagePath = `tables/${tableId}/${crypto.randomUUID()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from("eternel-media")
    .upload(storagePath, bytes, { contentType, cacheControl: "31536000", upsert: false });
  if (uploadError) throw uploadError;

  const { error: insertError } = await supabase.from("table_photos").insert({
    table_id: tableId,
    storage_path: storagePath,
    alt_text: `Фото столика`,
    sort_order: order,
    is_cover: order === 0,
    is_public: true,
  });
  if (insertError) {
    await supabase.storage.from("eternel-media").remove([storagePath]);
    throw insertError;
  }

  const { data: table } = await supabase.from("restaurant_tables").select("name").eq("id", tableId).maybeSingle();
  await telegram("sendMessage", {
    chat_id: chatId,
    text: `Фото сохранено для «${escapeHtml(table?.name ?? "столика")}». Всего фотографий: ${order + 1}. ${order === 0 ? "Это главное фото карточки." : "Фото добавлено в галерею карточки."}\nОтправьте следующее фото или нажмите «Завершить загрузку».`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Завершить загрузку", callback_data: `table_photos:done:${tableId}` }]] },
  });
  return true;
}

async function saveHeroBannerPhoto(userId: string, chatId: number, message: any) {
  const { data: session, error: sessionError } = await supabase.from("telegram_admin_sessions")
    .select("state,expires_at").eq("telegram_user_id", Number(userId)).maybeSingle();
  if (sessionError) throw sessionError;
  if (!session || session.state !== "hero_banner_photo" || new Date(session.expires_at).getTime() < Date.now()) return false;
  const photos = Array.isArray(message.photo) ? message.photo : [];
  if (!photos.length) return false;
  const photo = photos.reduce((best: any, item: any) =>
    Number(item.file_size ?? 0) > Number(best.file_size ?? 0) ? item : best, photos[0]);
  if (Number(photo.file_size ?? 0) > 15 * 1024 * 1024) {
    await telegram("sendMessage", { chat_id: chatId, text: "Файл больше 15 МБ. Отправьте изображение меньшего размера." });
    return true;
  }
  const file = await telegram("getFile", { file_id: photo.file_id });
  const filePath = String(file?.file_path ?? "");
  if (!filePath.startsWith("photos/")) throw new Error("telegram_banner_path_invalid");
  const ext = (filePath.split(".").pop() ?? "jpg").toLowerCase();
  const contentType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  const download = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${filePath}`);
  if (!download.ok) throw new Error("telegram_banner_download_failed");
  const bytes = new Uint8Array(await download.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > 15 * 1024 * 1024) throw new Error("telegram_banner_size_invalid");

  const { data: previous } = await supabase.from("site_settings")
    .select("setting_value").eq("setting_key", "hero_banner_url").maybeSingle();
  const storagePath = `hero/banner/${crypto.randomUUID()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from("eternel-media")
    .upload(storagePath, bytes, { contentType, cacheControl: "3600", upsert: false });
  if (uploadError) throw uploadError;
  const { error: settingError } = await supabase.from("site_settings").upsert({
    setting_key: "hero_banner_url", setting_value: storagePath, is_public: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: "setting_key" });
  if (settingError) {
    await supabase.storage.from("eternel-media").remove([storagePath]);
    throw settingError;
  }
  const oldPath = typeof previous?.setting_value === "string" ? previous.setting_value : "";
  if (oldPath.startsWith("hero/banner/")) await supabase.storage.from("eternel-media").remove([oldPath]);
  await supabase.from("telegram_admin_sessions").delete().eq("telegram_user_id", Number(userId));
  await telegram("sendMessage", {
    chat_id: chatId,
    text: "Главный баннер обновлён. Изображение сохранено, сайт будет использовать его после обновления страницы.",
    reply_markup: { inline_keyboard: [[{ text: "Управление баннером", callback_data: "hero_banner" }], [{ text: "Главное меню", callback_data: "home" }]] },
  });
  return true;
}

async function showHeroBanner(chatId: number, messageId?: number) {
  const { data } = await supabase.from("site_settings").select("setting_value")
    .eq("setting_key", "hero_banner_url").maybeSingle();
  const current = typeof data?.setting_value === "string" && data.setting_value ? "Загружен пользовательский баннер." : "Используется баннер по умолчанию.";
  const payload = {
    chat_id: chatId,
    text: `<b>Главный баннер ÉTERNEL</b>\\n${current}\\n\\nОтправьте новое изображение как фотографию (не документ). Оно заменит текущий баннер на сайте.`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "Загрузить новый баннер", callback_data: "hero_banner:upload" }],
      [{ text: "Вернуть баннер по умолчанию", callback_data: "hero_banner:reset" }],
      [{ text: "← Настройки", callback_data: "settings" }],
    ] },
  };
  if (messageId) await telegram("editMessageText", { ...payload, message_id: messageId });
  else await telegram("sendMessage", payload);
}

async function showTablePhotos(chatId: number, tableId: string) {
  const { data: rows, error } = await supabase.from("table_photos")
    .select("id,sort_order,is_cover").eq("table_id", tableId).order("sort_order", { ascending: true });
  if (error) throw error;
  const keyboard: any[] = [];
  for (const row of rows ?? []) {
    keyboard.push([{ text: `Удалить фото ${row.sort_order + 1}${row.is_cover ? " · главное" : ""}`, callback_data: `table_photo:delete:${row.id}:${tableId}` }]);
  }
  keyboard.push([{ text: "← К карточке столика", callback_data: `table:${tableId}` }]);
  await telegram("sendMessage", {
    chat_id: chatId,
    text: `<b>Фотографии столика</b>\nВсего: ${rows?.length ?? 0}\nПервое фото используется как главное, остальные — в галерее карточки.`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function deleteTablePhoto(photoId: string, tableId: string) {
  const { data: photo, error } = await supabase.from("table_photos")
    .select("id,storage_path,is_cover,sort_order").eq("id", photoId).eq("table_id", tableId).maybeSingle();
  if (error) throw error;
  if (!photo) return;
  const { error: deleteError } = await supabase.from("table_photos").delete().eq("id", photoId);
  if (deleteError) throw deleteError;
  const { error: storageError } = await supabase.storage.from("eternel-media").remove([photo.storage_path]);
  if (storageError) console.error("table photo storage cleanup failed");
  const { data: remaining, error: remainingError } = await supabase.from("table_photos")
    .select("id,storage_path,sort_order").eq("table_id", tableId).order("sort_order", { ascending: true });
  if (remainingError) throw remainingError;
  for (let i = 0; i < (remaining ?? []).length; i++) {
    const row = remaining![i];
    const { error: updateError } = await supabase.from("table_photos")
      .update({ sort_order: i, is_cover: i === 0 }).eq("id", row.id);
    if (updateError) throw updateError;
  }
}


async function showTableDetail(chatId: number, tableId: string, messageId?: number) {
  const { data: table, error } = await supabase.from("restaurant_tables")
    .select("id,name,table_type,description,base_hourly_price,is_active,is_public,sort_order")
    .eq("id", tableId).maybeSingle();
  if (error) throw error;
  if (!table) return;
  const { count: photoCount, error: photoCountError } = await supabase.from("table_photos")
    .select("id", { count: "exact", head: true }).eq("table_id", table.id);
  if (photoCountError) throw photoCountError;
  const text = `<b>${escapeHtml(table.name)}</b>\\nТип: ${escapeHtml(table.table_type ?? "не задан")}\\nЦена: ${Number(table.base_hourly_price).toLocaleString("ru-RU")} ₽/час\\nПорядок: ${table.sort_order}\\nСайт: ${table.is_public ? "опубликован" : "скрыт"}\\nСтатус: ${table.is_active ? "активен" : "выключен"}\\nФото: ${photoCount ?? 0}\\n\\nОписание: ${escapeHtml(table.description || "не заполнено")}`;
  const keyboard = [
    [{ text: "Добавить фотографии", callback_data: `table_photos:add:${table.id}` }],
    [{ text: `Управление фотографиями (${photoCount ?? 0})`, callback_data: `table_photos:list:${table.id}` }],
    [{ text: "Изменить цену", callback_data: `table_edit:price:${table.id}` }],
    [{ text: "Изменить название", callback_data: `table_edit:name:${table.id}` }],
    [{ text: "Изменить тип", callback_data: `table_edit:type:${table.id}` }],
    [{ text: "Изменить описание", callback_data: `table_edit:description:${table.id}` }],
    [{ text: table.is_active ? "Выключить столик" : "Включить столик", callback_data: `table_toggle:active:${table.id}` }],
    [{ text: table.is_public ? "Скрыть на сайте" : "Опубликовать на сайте", callback_data: `table_toggle:public:${table.id}` }],
    [
      { text: "↑ Выше", callback_data: `table_move:up:${table.id}` },
      { text: "↓ Ниже", callback_data: `table_move:down:${table.id}` },
    ],
    [{ text: "← К списку столиков", callback_data: "tables" }],
  ];
  const payload = { chat_id: chatId, text, parse_mode: "HTML", reply_markup: { inline_keyboard: keyboard } };
  if (messageId) await telegram("editMessageText", { ...payload, message_id: messageId });
  else await telegram("sendMessage", payload);
}

async function handleTableText(userId: string, chatId: number, value: string) {
  const { data: session, error: sessionError } = await supabase.from("telegram_admin_sessions")
    .select("state,payload,expires_at").eq("telegram_user_id", Number(userId)).maybeSingle();
  if (sessionError) throw sessionError;
  if (!session || new Date(session.expires_at).getTime() < Date.now()) return false;
  const tableId = String(session.payload?.table_id ?? "");
  if (!tableId) return false;
  const fields: Record<string, string> = {
    price: "base_hourly_price", name: "name", type: "table_type", description: "description",
  };
  const column = fields[session.state];
  if (!column) return false;
  let updateValue: string | number = value.trim();
  if (session.state === "price") {
    const normalized = value.trim().replace(/\\s/g, "").replace(",", ".");
    const amount = Number(normalized);
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) {
      await telegram("sendMessage", { chat_id: chatId, text: "Введите корректную цену числом от 0 до 10 000 000 ₽." });
      return true;
    }
    updateValue = amount;
  } else {
    if (!updateValue || updateValue.length > (session.state === "description" ? 4000 : 160)) {
      await telegram("sendMessage", { chat_id: chatId, text: "Текст пустой или слишком длинный. Отправьте значение ещё раз." });
      return true;
    }
  }
  const { error } = await supabase.from("restaurant_tables").update({ [column]: updateValue }).eq("id", tableId);
  if (error) throw error;
  await supabase.from("telegram_admin_sessions").delete().eq("telegram_user_id", Number(userId));
  await telegram("sendMessage", { chat_id: chatId, text: "Изменение сохранено." });
  await showTableDetail(chatId, tableId);
  return true;
}

async function moveTable(tableId: string, direction: "up" | "down") {
  const { data: current, error } = await supabase.from("restaurant_tables")
    .select("id,sort_order").eq("id", tableId).single();
  if (error) throw error;
  const comparison = direction === "up" ? "lt" : "gt";
  let query = supabase.from("restaurant_tables").select("id,sort_order").order("sort_order", { ascending: true });
  query = direction === "up" ? query.lt("sort_order", current.sort_order) : query.gt("sort_order", current.sort_order);
  const { data: neighborRows, error: neighborError } = await query.limit(1);
  if (neighborError) throw neighborError;
  const neighbor = neighborRows?.[0];
  if (!neighbor) return;
  const { error: firstError } = await supabase.from("restaurant_tables").update({ sort_order: neighbor.sort_order }).eq("id", current.id);
  if (firstError) throw firstError;
  const { error: secondError } = await supabase.from("restaurant_tables").update({ sort_order: current.sort_order }).eq("id", neighbor.id);
  if (secondError) throw secondError;
}

async function showStats(chatId: number, messageId?: number) {
  const [{ count: total }, { count: confirmed }, { count: cancelled }, { data: paidRows }] = await Promise.all([
    supabase.from("bookings").select("id", { count: "exact", head: true }),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("status", "confirmed"),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("status", "cancelled"),
    supabase.from("bookings").select("total_amount").eq("payment_status", "paid").limit(5000),
  ]);
  const paidTotal = (paidRows ?? []).reduce((sum: number, row: any) => sum + Number(row.total_amount ?? 0), 0);
  const payload = {
    chat_id: chatId,
    text: `<b>Статистика ÉTERNEL</b>\n\nВсего бронирований: ${total ?? 0}\nПодтверждено: ${confirmed ?? 0}\nОтменено: ${cancelled ?? 0}\nОплаченная сумма по бронированиям: ${paidTotal.toLocaleString("ru-RU")} ₽\n\nСумма рассчитана по текущим записям со статусом оплаты «paid».`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Главное меню", callback_data: "home" }]] },
  };
  if (messageId) await telegram("editMessageText", { ...payload, message_id: messageId });
  else await telegram("sendMessage", payload);
}

async function showSettings(chatId: number, messageId?: number) {
  const { data, error } = await supabase.from("site_settings").select("setting_key,setting_value").order("setting_key");
  if (error) throw error;
  const visible = new Set(["restaurant_timezone", "operating_mode", "minimum_booking_lead_minutes", "prepayment_mode", "payment_mode", "loyalty_accrual_percent", "loyalty_expiry_months", "tips_enabled", "guest_registration_required"]);
  const lines = (data ?? []).filter((item: any) => visible.has(item.setting_key)).map((item: any) =>
    `• ${escapeHtml(item.setting_key)}: ${escapeHtml(typeof item.setting_value === "object" ? JSON.stringify(item.setting_value) : item.setting_value)}`
  );
  const payload = {
    chat_id: chatId,
    text: `<b>Основные настройки</b>\n\n${lines.join("\n") || "Настройки не найдены."}\n\nВыберите нужный раздел для управления оформлением сайта.`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Главный баннер сайта", callback_data: "hero_banner" }], [{ text: "Главное меню", callback_data: "home" }]] },
  };
  if (messageId) await telegram("editMessageText", { ...payload, message_id: messageId });
  else await telegram("sendMessage", payload);
}

async function handleUpdate(update: any) {
  const message = update.message;
  const callback = update.callback_query;
  const from = message?.from ?? callback?.from;
  const chatId = message?.chat?.id ?? callback?.message?.chat?.id;
  const userId = String(from?.id ?? "");
  if (!userId || !ADMIN_IDS.has(userId) || !chatId) return;

  const displayName = [from?.first_name, from?.last_name].filter(Boolean).join(" ").slice(0, 160) || "ÉTERNEL admin";
  const { error: adminError } = await supabase.from("telegram_admins").upsert({
    telegram_user_id: Number(userId),
    display_name: displayName,
    is_active: true,
  }, { onConflict: "telegram_user_id" });
  if (adminError) throw adminError;

  if (message?.photo?.length) {
    const handled = await saveTablePhoto(userId, chatId, message);
    if (handled) return;
  }

  if (message?.text && !message.text.startsWith("/start") && !message.text.startsWith("/menu")) {
    const handled = await handleTableText(userId, chatId, message.text);
    if (handled) return;
  }

  if (message?.text?.startsWith("/start") || message?.text?.startsWith("/menu")) {
    await sendMenu(chatId);
    return;
  }

  if (!callback) return;
  await telegram("answerCallbackQuery", { callback_query_id: callback.id });
  const data = String(callback.data ?? "");
  const messageId = callback.message?.message_id;

  if (data === "hero_banner") return showHeroBanner(chatId, messageId);
  if (data === "hero_banner:upload") {
    await supabase.from("telegram_admin_sessions").upsert({
      telegram_user_id: Number(userId), state: "hero_banner_photo", payload: {},
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }, { onConflict: "telegram_user_id" });
    await telegram("sendMessage", { chat_id: chatId, text: "Отправьте изображение нового главного баннера как фотографию. Оно будет обрезано средствами отображения сайта под размер hero-блока; оригинал сохранится без изменения. Сессия действует 60 минут.", reply_markup: { inline_keyboard: [[{ text: "Отмена", callback_data: "hero_banner" }]] } });
    return;
  }
  if (data === "hero_banner:reset") {
    const { data: old } = await supabase.from("site_settings").select("setting_value").eq("setting_key", "hero_banner_url").maybeSingle();
    const { error } = await supabase.from("site_settings").delete().eq("setting_key", "hero_banner_url");
    if (error) throw error;
    const oldPath = typeof old?.setting_value === "string" ? old.setting_value : "";
    if (oldPath.startsWith("hero/banner/")) await supabase.storage.from("eternel-media").remove([oldPath]);
    return showHeroBanner(chatId, messageId);
  }
  if (data.startsWith("table_photos:add:")) {
    const tableId = data.slice("table_photos:add:".length);
    await setPhotoSession(userId, tableId);
    await telegram("sendMessage", { chat_id: chatId, text: "Отправьте фотографии этого столика. Первое загруженное фото станет главным, остальные попадут в галерею. Можно отправить несколько фото одним альбомом. Загрузка действует 60 минут.", reply_markup: { inline_keyboard: [[{ text: "Завершить загрузку", callback_data: `table_photos:done:${tableId}` }]] } });
    return;
  }
  if (data.startsWith("table_photos:list:")) return showTablePhotos(chatId, data.slice("table_photos:list:".length));
  if (data.startsWith("table_photos:done:")) {
    const tableId = data.slice("table_photos:done:".length);
    await finishPhotoSession(userId);
    await showTableDetail(chatId, tableId);
    return;
  }
  if (data.startsWith("table_photo:delete:")) {
    const [, , photoId, tableId] = data.split(":");
    await deleteTablePhoto(photoId, tableId);
    await showTablePhotos(chatId, tableId);
    return;
  }
  if (data.startsWith("table:")) return showTableDetail(chatId, data.slice(6), messageId);
  if (data.startsWith("table_edit:")) {
    const [, field, tableId] = data.split(":");
    const prompts: Record<string, string> = {
      price: "Отправьте новую почасовую цену в рублях (например, 2500).",
      name: "Отправьте новое название столика.",
      type: "Отправьте тип столика.",
      description: "Отправьте новое описание столика.",
    };
    if (prompts[field]) {
      await setTableSession(userId, field, tableId);
      await telegram("sendMessage", { chat_id: chatId, text: prompts[field] + "\\nСессия действует 15 минут." });
    }
    return;
  }
  if (data.startsWith("table_toggle:")) {
    const [, field, tableId] = data.split(":");
    const { data: table, error } = await supabase.from("restaurant_tables")
      .select("is_active,is_public").eq("id", tableId).single();
    if (error) throw error;
    const patch = field === "active" ? { is_active: !table.is_active } : { is_public: !table.is_public };
    const { error: updateError } = await supabase.from("restaurant_tables").update(patch).eq("id", tableId);
    if (updateError) throw updateError;
    return showTableDetail(chatId, tableId, messageId);
  }
  if (data.startsWith("table_move:")) {
    const [, direction, tableId] = data.split(":");
    if (direction === "up" || direction === "down") await moveTable(tableId, direction);
    return showTableDetail(chatId, tableId, messageId);
  }
  if (data === "home") return sendMenu(chatId, messageId);
  if (data === "tables") return showTables(chatId, messageId);
  if (data === "stats") return showStats(chatId, messageId);
  if (data === "settings") return showSettings(chatId, messageId);
  if (data.startsWith("bookings:")) {
    const offset = Math.max(0, Number(data.split(":")[1]) || 0);
    return showBookings(chatId, offset, messageId);
  }
  if (data.startsWith("visit:") || data.startsWith("noshow:")) {
    const [, bookingId] = data.split(":");
    const attendance_status = data.startsWith("visit:") ? "visited" : "no_show";
    const { error } = await supabase.from("bookings")
      .update({ attendance_status })
      .eq("id", bookingId)
      .eq("status", "confirmed")
      .eq("attendance_status", "not_marked");
    if (error) throw error;
    return showBookings(chatId, 0, messageId);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!BOT_TOKEN || !WEBHOOK_SECRET || ADMIN_IDS.size === 0) {
    return json({ error: "telegram_admin_not_configured" }, 503);
  }
  const suppliedSecret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (suppliedSecret.length !== WEBHOOK_SECRET.length) return json({ error: "unauthorized" }, 401);
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(suppliedSecret)),
    crypto.subtle.digest("SHA-256", encoder.encode(WEBHOOK_SECRET)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left[i] ^ right[i];
  if (mismatch !== 0) return json({ error: "unauthorized" }, 401);

  try {
    const update = await req.json();
    await handleUpdate(update);
    return json({ ok: true });
  } catch (error) {
    console.error("eternel-admin-bot error", error instanceof Error ? error.message : "unknown");
    return json({ ok: false }, 200);
  }
});
