package idgen

import "github.com/google/uuid"

// NewUUIDv7 sinh khóa định danh UUIDv7 sắp xếp tự nhiên theo thời gian (ADR-002).
func NewUUIDv7() (uuid.UUID, error) {
	return uuid.NewV7()
}

// MustUUIDv7 sinh UUIDv7 và panic nếu hệ thống không cấp được byte ngẫu nhiên.
func MustUUIDv7() uuid.UUID {
	id, err := uuid.NewV7()
	if err != nil {
		panic(err)
	}
	return id
}
