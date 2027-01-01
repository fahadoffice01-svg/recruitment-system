export const MESSAGE_MAX = 2000;

/** المراسلة لطلب نشط أو معيّن. بعد الرفض أو السحب تبقى مقروءة للطرفين */
export const MESSAGE_STATUSES = ["ACTIVE", "HIRED"] as const;
export const openToMessages = (status: string) => (MESSAGE_STATUSES as readonly string[]).includes(status);
