import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// Khi chạy cả bộ test song song máy chậm, mặc định 1000 ms của findBy*/waitFor dễ hết hạn.
configure({ asyncUtilTimeout: 3000 });
