export interface PublicTicket { id: number; name: string; price: number; remainingQuantity: number; }
export interface CustomerSummary { id: number; fullName: string; avatarUrl?: string; ticketCount: number; }
export interface PublicEvent {
  id: number; title: string; description?: string; eventSpeakers?: string; coverImage?: string; location: string;
  startTime: string; endTime: string; remainingQuantity: number; tickets: PublicTicket[];
  organizerName?: string; organizerAvatarUrl?: string;
  categories?: string[];
}
export interface PublicEventPage {
  items: PublicEvent[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  categoryCounts?: Record<string, number>;
}

export interface PublicEventFilterParams {
  search?: string;
  sort?: string;
  page?: number;
  ticketType?: "all" | "free" | "paid" | "both";
  minPrice?: number;
  maxPrice?: number;
  categories?: string[];
  startDate?: string;
  endDate?: string;
}

export interface BookingItem {
  id: number; ticketTypeId: number; ticketTypeName: string; unitPrice: number; status: string;
  attendeeName?: string; attendeeEmail?: string; attendeePhone?: string; hasFaceId: boolean;
  ticketCode?: string; qrCodeUrl?: string; hasActiveClaimLink: boolean;
}
export interface BookingPayment { bankCode: string; accountNumber: string; accountName: string; memo: string; amount: number; qrUrl: string; checkoutUrl?: string; }
export interface Booking {
  id: number; orderCode: string; eventId: number; eventTitle: string; location: string; startTime: string;
  status: string; totalAmount: number; serverTime: string; expiresAt?: string; paymentExpiresAt?: string;
  paidAt?: string; items: BookingItem[]; payment?: BookingPayment; emailSent: boolean;
}

export interface CustomerTicket {
  orderCode: string; itemId: number; eventTitle: string; location: string; startTime: string; endTime: string;
  gate: string; ticketTypeName: string; price: number; ticketCode: string; qrCodeUrl: string;
  attendeeName?: string; attendeeEmail?: string; attendeePhone?: string;
  hasFaceId: boolean; status: string; checkedInAt?: string;
  ticketId?: number; attendeeFaceUrl?: string;
}
export interface CustomerTickets {
  pendingOrders: Booking[]; tickets: CustomerTicket[]; page: number; totalPages: number; totalCount: number;
  allCount: number; freeCount: number; paidCount: number; missingFaceCount: number; serverTime: string;
}
export interface DigitalPass { ticket: CustomerTicket; faceImage?: string; }
export interface DynamicQrPayload { payload: string; secondsLeft: number; windowIndex: number; serverTime: string; }
export interface ClaimLink { token: string; expiresAt: string; }
export interface ClaimTicket {
  eventTitle: string;
  ticketTypeName: string;
  expiresAt: string;
  serverTime: string;
  ticketCode?: string;
  qrCodeUrl?: string;
  attendeeName?: string;
  location?: string;
  startTime?: string;
  endTime?: string;
  faceImage?: string;
  dynamicQrPayload?: string;
  dynamicQrSecondsLeft?: number;
}
