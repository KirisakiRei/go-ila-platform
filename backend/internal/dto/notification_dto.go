package dto

// DismissNotificationsRequest menerima satu atau beberapa kunci notifikasi posisi
// (format "<position_id>:<status>") yang telah dibaca/ditutup oleh user.
type DismissNotificationsRequest struct {
	EventKeys []string `json:"event_keys" binding:"required,min=1,max=50,dive,required,min=3,max=96"`
}

// NotificationDismissalsResponse mengembalikan daftar kunci notifikasi terbaru
// yang sudah ditutup user agar frontend menyaring lonceng secara sinkron lintas perangkat.
type NotificationDismissalsResponse struct {
	DismissedKeys []string `json:"dismissed_keys"`
}
