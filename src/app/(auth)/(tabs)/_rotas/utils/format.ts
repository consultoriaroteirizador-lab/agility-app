import { format, formatDistanceStrict, isToday, isTomorrow } from 'date-fns';
import { ptBR } from 'date-fns/locale';

import type { RoutingResponse } from '@/domain/agility/routing/dto';
import { appDayKey, formatHHmm, parseCalendarDay } from '@/functions/dateFunctions';

type DateInput = Date | string | null | undefined;

function toDate(value: DateInput): Date | null {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function capitalize(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Data da rota (dia-calendário) em formato relativo, SEM hora:
 *  - Hoje    → "Hoje"
 *  - Amanhã  → "Amanhã"
 *  - Outros  → "Sex, 22/07"
 *
 * `route.date` é date-only (o backend grava meia-noite UTC); não há hora real a
 * mostrar — a hora antiga ("· 09:00") era a meia-noite-UTC vista no fuso do
 * device. Usa [parseCalendarDay] pra derivar o dia sem deslocar o fuso (senão o
 * dia e a classificação Hoje/Amanhã voltavam 1 dia em UTC-3). Horas reais (início
 * da rota) vêm de `startedAt` via [formatRelativeSince].
 */
export function formatRouteDate(value: DateInput): string | null {
    const date = parseCalendarDay(value);
    if (!date) return null;

    if (isToday(date)) return 'Hoje';
    if (isTomorrow(date)) return 'Amanhã';

    // No ptBR do date-fns, a forma curta de 3 letras é 'EEEEEE' ("qua", "sex");
    // 'EEE' devolve o nome cheio ("quarta").
    const weekday = capitalize(format(date, 'EEEEEE', { locale: ptBR }));
    return `${weekday}, ${format(date, 'dd/MM')}`;
}

/**
 * Rótulo de quando a rota começa — o MESMO campo pelo qual a lista é ordenada
 * (ver `routeOrder.ts`). Lista ordenada por um campo e rótulo mostrando outro é
 * pior que a bagunça original: o motorista via dois cards "Hoje" em uma ordem
 * sem explicação na tela.
 *
 *  - com `plannedStartAt` (instante) → "Hoje · 07:30", "Sex, 22/07 · 14:00";
 *  - sem ele, cai no dia-calendário `date` → "Hoje" (sem hora: não existe hora
 *    a mostrar, e a antiga "· 09:00" era a meia-noite-UTC lida no fuso do
 *    aparelho).
 *
 * O DIA vem do MESMO campo que a hora: para `plannedStartAt` ele é extraído no
 * fuso da operação via [appDayKey] (ler o instante com getters locais devolveria
 * o dia errado em aparelho fora de UTC-3).
 *
 * `startedAt` fica de fora de propósito — a rota já iniciada mostra "Iniciada há
 * X" no rodapé do card, e repetir a hora real aqui só duplicaria a informação.
 */
export function formatRouteSchedule(
    route: Pick<RoutingResponse, 'date'> & Partial<Pick<RoutingResponse, 'plannedStartAt'>>
): string | null {
    const plannedDay = appDayKey(route.plannedStartAt);
    if (plannedDay) {
        const dayLabel = formatRouteDate(plannedDay);
        const time = formatHHmm(route.plannedStartAt, '');
        if (dayLabel && time) return `${dayLabel} · ${time}`;
        return dayLabel;
    }

    return formatRouteDate(route.date);
}

/**
 * Tempo decorrido entre um instante e `now`: "há 25 minutos". null quando a data
 * é inválida. Menos de um minuto, ou instante no futuro (relógio do aparelho atrás
 * do servidor), vira "agora": quem chama atualiza `now` por minuto (`useNow`), e
 * "há 1 segundo" / "em 4 segundos" ficariam parados na tela.
 */
export function formatRelativeSince(value: DateInput, now: Date = new Date()): string | null {
    const date = toDate(value);
    if (!date) return null;
    if (now.getTime() - date.getTime() < 60_000) return 'agora';
    return formatDistanceStrict(date, now, { addSuffix: true, locale: ptBR });
}

/** Duração legível: <60 → "45 min"; senão "1h20" / "2h" (sem minutos quebrados). */
export function formatDuration(minutes: number | null | undefined): string {
    if (!minutes || minutes <= 0) return '0 min';
    const total = Math.round(minutes);
    if (total < 60) return `${total} min`;
    const hours = Math.floor(total / 60);
    const mins = total % 60;
    return mins > 0 ? `${hours}h${String(mins).padStart(2, '0')}` : `${hours}h`;
}

/** Distância com 1 casa e vírgula decimal: "12,7 km". */
export function formatDistance(km: number | null | undefined): string {
    if (!km || km <= 0) return '0 km';
    return `${km.toFixed(1).replace('.', ',')} km`;
}

function groupThousands(intPart: string): string {
    return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Moeda BRL: "R$ 1.234,00". Retorna null quando 0/null para que a UI possa
 * esconder a pill em vez de mostrar "R$ 0,00".
 */
export function formatCurrency(value: number | null | undefined): string | null {
    if (!value) return null;
    const [int, dec] = Math.abs(value).toFixed(2).split('.');
    return `R$ ${groupThousands(int)},${dec}`;
}
