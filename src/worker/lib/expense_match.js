// 지출 가맹점명 별칭 매칭 + 수동 수정 필드 잠금 헬퍼 (schema.js에서 도메인 로직 분리)

// 수동 수정 전 원래 이름(A)은 별칭으로 보관한다. 혜택 사진은 A 이름으로
// 오므로 혜택 매칭에서 현재 이름(B)과 별칭을 함께 본다.
export const parseNameAliases = (row) => {
  try {
    const v = JSON.parse(row?.name_aliases || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : [];
  } catch { return []; }
};

export const withNameAlias = (row, oldName, newName) => {
  const list = parseNameAliases(row);
  const old = String(oldName || "").trim();
  if (old && old !== String(newName || "").trim() && !list.includes(old)) list.push(old);
  return JSON.stringify(list.filter((x) => x !== String(newName || "").trim()));
};

// 승인 문자 이름은 최대 6글자까지만 온다. 사진 속 전체 이름과 비교할 때는
// 앞 6글자가 맞으면 같은 가맹점으로 본다. 공백은 세지 않으며(문자 절단
// 지점에 공백이 끼면 공백 뺀 글자가 5자만 남을 수 있어, 5자 이상인 쪽이
// 다른 쪽의 접두사여도 같은 것으로 본다). 구분자 뒤 부가 표기는 뺀다.
export const expenseNameKey = (s) =>
  String(s || "").split(/[|ㅣ]/)[0].replace(/\s+/g, "").trim();

export const expenseNamesMatch6 = (a, b) => {
  const na = expenseNameKey(a), nb = expenseNameKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const head = (s) => [...s].slice(0, 6).join("");
  if (head(na) === head(nb)) return true;
  const [short, long] = [...na].length < [...nb].length ? [na, nb] : [nb, na];
  return [...short].length >= 5 && long.startsWith(short);
};

// 현재 이름과 수동 수정 전 별칭 중 하나라도 사진 이름과 앞 6글자가 맞으면
// 같은 건이다 (별칭이 승인 문자 절단본이어도 사진 전체 이름과 맞는다).
export const expenseRowNameMatches6 = (row, name) =>
  [row?.name, ...parseNameAliases(row)].some((nm) => expenseNamesMatch6(nm, name));

// 수동 수정 필드 잠금: 사용자가 직접 바꾼 필드는 사진/혜택 호출이
// 건드리지 않는다 (이름·결제일시·금액·실지출·할인·적립·유형·종류·지출수익·메모).
export const EXPENSE_LOCKABLE_FIELDS = ["name", "paid_at", "amount", "actual",
  "card_discount", "prime", "category", "method", "io", "memo"];

export const parseLockedFields = (row) => {
  try {
    const v = JSON.parse(row?.locked_fields || "[]");
    return Array.isArray(v) ? v.filter((x) => EXPENSE_LOCKABLE_FIELDS.includes(x)) : [];
  } catch { return []; }
};

export const isFieldLocked = (row, field) =>
  parseLockedFields(row).includes(field) || (field === "name" && !!row?.name_locked);

export const withLockedFields = (row, fields) => JSON.stringify(
  [...new Set([...parseLockedFields(row),
    ...(row?.name_locked ? ["name"] : []), ...fields])]
    .filter((x) => EXPENSE_LOCKABLE_FIELDS.includes(x)));

export const expenseFieldEq = (field, a, b) => {
  const numeric = ["amount", "actual", "card_discount", "prime"].includes(field);
  const norm = (v) => (v === null || v === undefined || v === "")
    ? (numeric ? 0 : null)
    : numeric ? Number(v) : String(v).trim();
  return norm(a) === norm(b);
};
