using EventPass.Application.DTOs.Events;
using EventPass.Domain.Entities;

namespace EventPass.Application.Interfaces
{
    public interface IEventService
    {
    Task<Event> CreateEventAsync(CreateEventDto dto);
        
        Task<Event> UpdateEventAsync(int eventId, CreateEventDto dto);
        
        Task CancelEventAsync(int eventId, string reason, bool isConfirmed);
        
        Task<string> RefreshKioskTokenAsync(int kioskId, string adminPassword);
        Task<Kiosk> AddKioskAsync(int eventId, UpsertKioskDto dto);
        Task<Kiosk> UpdateKioskAsync(int eventId, int kioskId, UpsertKioskDto dto);
        Task<string> RegenerateKioskTokenAsync(int eventId, int kioskId);
        Task DeleteKioskAsync(int eventId, int kioskId);
        Task<PaginatedEventResponse> GetEventsAsync(int page, int pageSize, string search, string status);
        Task<Event> GetEventByIdAsync(int id);
    }
}