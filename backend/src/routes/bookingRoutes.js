const user = getActiveSessionUser();
      const isAdminSession =
        window.location.pathname.includes('admin') ||
        (user && String(user.role).toLowerCase() === 'admin');

      if (typeof apiRequest === 'function') {
        try {
          const endpoint = isAdminSession ? '/bookings' : '/bookings/my';
          const resBookings = await apiRequest(endpoint);
          const apiBookings = Array.isArray(resBookings)
            ? resBookings
            : (Array.isArray(resBookings?.data)
                ? resBookings.data
                : (Array.isArray(resBookings?.bookings) ? resBookings.bookings : []));

          apiBookings.forEach((raw, idx) => {
            const norm = normalizeBooking(raw, idx, roomMap);
            const sameIdKey = Array.from(mergedBookings.entries()).find(
              ([, item]) => String(item.id) === String(norm.id)
            )?.[0];
            if (sameIdKey && sameIdKey !== norm.kode_booking) {
              mergedBookings.delete(sameIdKey);
            }
            mergedBookings.set(norm.kode_booking, norm);
          });

          if (apiBookings.length > 0) {
            localStorage.setItem('labkom_saved_bookings', JSON.stringify(Array.from(mergedBookings.values())));
          }
        } catch (err) {
          console.error('Gagal mengambil data booking dari server:', err);
        }
      }