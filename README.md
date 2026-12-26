# eProperty TicketDesk

Sistem Ticketing & Kanban Support modern bergaya Trello + ERP, dibangun *config-driven* dari nol dengan **.NET 9 + SQL Server (EF Core)** dan **React 19 + TypeScript + Tailwind CSS**.

## Fitur Utama
- **Config-Driven Workflows (Zero Hardcode):** Kolom Kanban (`BoardStages`), Prioritas & SLA (`Priorities`), dan Kategori Issue (`Categories`) dapat dikelola langsung dari menu **Konfigurasi**.
- **Dual Flow:** Client dapat melaporkan issue langsung melalui **Portal Klien**, atau Admin/Support membuatkan tiket atas nama Client dan melakukan **Assign** ke tim teknis (`Support`/`Developer`).
- **Trello-Style Board & Card Detail:** Drag-and-drop antar kolom, Checklist subtasks, Public Reply vs Internal Note, dan Activity Log.
- **CI/CD:** Push ke branch `Release` atau tag `v*` otomatis mem-build paket `win-x64` self-contained ke GitHub Releases.
