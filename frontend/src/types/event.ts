export interface CreateTicketDto {
  name: string;
  price: number;
  quantity: number;
  description: string;
}

export interface CreateKioskDto {
  name: string;
  location?: string | null;
  secretToken: string;
}

export interface KioskItem {
  id: number;
  eventId?: number;
  name: string;
  location?: string | null;
  secretToken: string;
  isActive: boolean;
}

export interface UpsertKioskPayload {
  name: string;
  location?: string | null;
  secretToken?: string | null;
  isActive: boolean;
}

export interface CreateEventDto {
  organizerId?: number; 
  organizerName: string;
  organizerEmail: string;
  organizerWebsite: string;
  organizerLegalId: string;
  organizerLogo: string;
  eventSpeakers: string;
  organizerHotline: string;
  title: string;
  description: string;
  location: string;
  eventImages: string[];
  emailSubject: string;
  emailCheckinNote: string;
  publicTime: string;
  openTicketTime: string;
  closeTicketTime: string;
  openKioskTime: string;
  startTime: string;
  endTime: string;
  tickets: CreateTicketDto[];
  kiosks: CreateKioskDto[];
}

export interface EventSummaryDto {
  id: number;
  title: string;
  status: 'open' | 'upcoming' | 'ended' | 'cancelled';
  statusText: string;
  startTime: string;
  location: string;
  coverImage: string;
  sold: number;
  total: number;
}

export interface PaginatedEventResponse {
  items: EventSummaryDto[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface EventDetailResponse extends CreateEventDto {
  id: number;
  status: number;
  createdAt: string;
  tickets: (CreateTicketDto & { id: number; description: string; quantitySold: number })[];
  kiosks: KioskItem[];
}