import type { EmploymentType, FacilityType, Role } from '@shisetsu/shared';

export interface RegionSeed {
  code: string;
  name: string;
}

export interface FacilitySeed {
  code: string;
  name: string;
  type: FacilityType;
  /** null chỉ với headquarters. */
  regionCode: string | null;
  /** Mã NV trưởng cơ sở (chỉ cơ sở care). */
  managerEmployeeCode: string | null;
}

export interface UserSeed {
  employeeCode: string;
  name: string;
  email: string | null;
  role: Role;
  title: string | null;
  employmentType: EmploymentType;
  facilityCode: string;
  /** YYYY-MM-DD */
  lockDate: string | null;
}

export interface SeedData {
  regions: RegionSeed[];
  facilities: FacilitySeed[];
  users: UserSeed[];
}

const REGIONS: { name: string; short: string }[] = [
  { name: '北海道エリア', short: '北海道' },
  { name: '東北エリア', short: '東北' },
  { name: '関東エリア', short: '関東' },
  { name: '中部エリア', short: '中部' },
  { name: '関西エリア', short: '関西' },
  { name: '中国エリア', short: '中国' },
  { name: '四国エリア', short: '四国' },
  { name: '九州エリア', short: '九州' },
];

const CARE_FACILITY_COUNT = 230;
const TOTAL_USERS = 4000;
const HQ_ADMIN_COUNT = 5;

/** Họ/tên giả (không phải người thật), ghép theo chỉ số để tất định. */
const SURNAMES = [
  '佐藤',
  '鈴木',
  '高橋',
  '田中',
  '伊藤',
  '渡辺',
  '山本',
  '中村',
  '小林',
  '加藤',
  '吉田',
  '山田',
  '佐々木',
  '山口',
  '松本',
  '井上',
  '木村',
  '林',
  '清水',
  '山崎',
];
const GIVEN_NAMES = [
  '花子',
  '太郎',
  '美咲',
  '健太',
  '陽子',
  '大輔',
  '由美',
  '翔太',
  '恵子',
  '拓也',
  '直美',
  '和也',
  '裕子',
  '誠',
  '明美',
  '亮',
  '久美子',
  '修',
  '真由美',
  '浩',
];

const STAFF_TITLES = ['介護職員', '介護職員', '看護師', '生活相談員', '機能訓練指導員'];

const pad = (n: number, width: number): string => String(n).padStart(width, '0');

function fakeName(personIndex: number): string {
  const surname = SURNAMES[personIndex % SURNAMES.length];
  const given = GIVEN_NAMES[Math.floor(personIndex / SURNAMES.length) % GIVEN_NAMES.length];
  return `${surname} ${given}`;
}

const emailOf = (employeeCode: string): string => `${employeeCode.toLowerCase()}@example.com`;

/** Số cơ sở care của khu vực thứ i: chia đều 230 cho 8 (6 khu vực 29, 2 khu vực 28). */
function careCountOf(regionIndex: number): number {
  const base = Math.floor(CARE_FACILITY_COUNT / REGIONS.length);
  return regionIndex < CARE_FACILITY_COUNT % REGIONS.length ? base + 1 : base;
}

/** Dữ liệu mẫu tất định (không random): gọi bao nhiêu lần cũng ra cùng kết quả. */
export function buildSeedData(): SeedData {
  const regions: RegionSeed[] = REGIONS.map((r, i) => ({
    code: `R-${pad(i + 1, 2)}`,
    name: r.name,
  }));

  const hq: FacilitySeed = {
    code: 'HQ-001',
    name: '本社',
    type: 'headquarters',
    regionCode: null,
    managerEmployeeCode: null,
  };
  const offices: FacilitySeed[] = REGIONS.map((r, i) => ({
    code: `AO-${pad(i + 1, 2)}`,
    name: `${r.short}エリア事務所`,
    type: 'area_office',
    regionCode: regions[i].code,
    managerEmployeeCode: null,
  }));

  const care: FacilitySeed[] = [];
  REGIONS.forEach((r, i) => {
    for (let n = 1; n <= careCountOf(i); n++) {
      const isTest = i === 0 && n <= 2;
      care.push({
        code: isTest ? `F-TEST-0${n}` : `CB-${pad(i + 1, 2)}-${pad(n, 3)}`,
        name: isTest ? `テスト施設${n === 1 ? 'A' : 'B'}` : `ケアホーム${r.short}${pad(n, 3)}`,
        type: 'care',
        regionCode: regions[i].code,
        managerEmployeeCode: null,
      });
    }
  });

  const users: UserSeed[] = [];
  const add = (u: Omit<UserSeed, 'name'>, name?: string): void => {
    users.push({ ...u, name: name ?? fakeName(users.length) });
  };

  for (let k = 0; k < HQ_ADMIN_COUNT; k++) {
    const code = k === 0 ? 'T-HQ-01' : `H-${pad(k + 1, 4)}`;
    add(
      {
        employeeCode: code,
        email: emailOf(code),
        role: 'hq_admin',
        title: '本社管理者',
        employmentType: 'full_time',
        facilityCode: hq.code,
        lockDate: null,
      },
      k === 0 ? 'テスト本部管理者' : undefined,
    );
  }

  offices.forEach((office, k) => {
    const code = k === 0 ? 'T-AREA-01' : `A-${pad(k + 1, 4)}`;
    add(
      {
        employeeCode: code,
        email: emailOf(code),
        role: 'area_admin',
        title: 'エリアマネージャー',
        employmentType: 'full_time',
        facilityCode: office.code,
        lockDate: null,
      },
      k === 0 ? 'テストエリア管理者' : undefined,
    );
  });

  care.forEach((facility, k) => {
    const code = k === 0 ? 'T-FAC-01' : `M-${pad(k + 1, 4)}`;
    facility.managerEmployeeCode = code;
    add(
      {
        employeeCode: code,
        email: emailOf(code),
        role: 'facility_manager',
        title: '施設長',
        employmentType: 'full_time',
        facilityCode: facility.code,
        lockDate: null,
      },
      k === 0 ? 'テスト施設長' : undefined,
    );
  });

  // Còn lại là staff, phân đều vòng tròn vào các cơ sở care (staff đầu tiên = T-STAFF-01 ở F-TEST-01).
  const staffCount = TOTAL_USERS - users.length;
  for (let s = 0; s < staffCount; s++) {
    const code = s === 0 ? 'T-STAFF-01' : `S-${pad(s + 1, 5)}`;
    const mod10 = s % 10;
    add(
      {
        employeeCode: code,
        email: s % 2 === 1 ? emailOf(code) : null,
        role: 'staff',
        title: STAFF_TITLES[s % STAFF_TITLES.length],
        employmentType:
          mod10 === 3 || mod10 === 7 ? 'part_time' : mod10 === 5 ? 'contract' : 'full_time',
        facilityCode: care[s % care.length].code,
        lockDate: s % 400 === 199 ? '2099-03-31' : s % 400 === 399 ? '2099-06-30' : null,
      },
      s === 0 ? 'テスト職員' : undefined,
    );
  }

  return { regions, facilities: [hq, ...offices, ...care], users };
}
