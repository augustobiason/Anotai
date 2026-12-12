import React from 'react';
import {
  BarChart3,
  BookOpen,
  Brain,
  Briefcase,
  Building2,
  Calendar,
  Camera,
  Car,
  Code2,
  Coffee,
  Compass,
  Cpu,
  Dog,
  Dumbbell,
  Film,
  Folder,
  Globe,
  GraduationCap,
  Heart,
  Home,
  Landmark,
  Layers,
  Leaf,
  Lightbulb,
  MapPin,
  Mic,
  Music,
  Newspaper,
  Palette,
  PenLine,
  PiggyBank,
  Plane,
  Scale,
  Shield,
  Stethoscope,
  Sun,
  Target,
  User,
  Users,
  Utensils,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { AreaIconKey } from '../types/anotai';

const ICON_MAP: Record<
  AreaIconKey,
  React.ComponentType<{ className?: string; strokeWidth?: number }>
> = {
  user: User,
  briefcase: Briefcase,
  newspaper: Newspaper,
  heart: Heart,
  book: BookOpen,
  wallet: Wallet,
  compass: Compass,
  layers: Layers,
  landmark: Landmark,
  folder: Folder,
  target: Target,
  pen: PenLine,
  home: Home,
  users: Users,
  utensils: Utensils,
  coffee: Coffee,
  leaf: Leaf,
  sun: Sun,
  dumbbell: Dumbbell,
  stethoscope: Stethoscope,
  dog: Dog,
  graduation: GraduationCap,
  brain: Brain,
  code: Code2,
  cpu: Cpu,
  chart: BarChart3,
  piggy: PiggyBank,
  scale: Scale,
  building: Building2,
  lightbulb: Lightbulb,
  music: Music,
  camera: Camera,
  film: Film,
  mic: Mic,
  palette: Palette,
  globe: Globe,
  plane: Plane,
  car: Car,
  map: MapPin,
  calendar: Calendar,
  shield: Shield,
  wrench: Wrench,
};

export type AreaIconCategory = 'essenciais' | 'vida' | 'trabalho' | 'cultura' | 'organizacao';

export interface AreaIconOption {
  key: AreaIconKey;
  label: string;
  category: AreaIconCategory;
  keywords?: string;
}

export const AREA_ICON_CATEGORY_LABELS: Record<AreaIconCategory | 'todos', string> = {
  todos: 'Todos',
  essenciais: 'Essenciais',
  vida: 'Vida e saúde',
  trabalho: 'Trabalho e estudo',
  cultura: 'Cultura e criação',
  organizacao: 'Rotina e mundo',
};

export const AREA_ICON_OPTIONS: AreaIconOption[] = [
  // Essenciais (12 originais preservados)
  { key: 'user', label: 'Pessoa', category: 'essenciais', keywords: 'eu pessoal identidade' },
  { key: 'briefcase', label: 'Carreira', category: 'essenciais', keywords: 'trabalho emprego negocio' },
  { key: 'newspaper', label: 'Jornalismo', category: 'essenciais', keywords: 'noticia pauta imprensa coluna' },
  { key: 'heart', label: 'Saúde', category: 'essenciais', keywords: 'bem estar amor coracao' },
  { key: 'book', label: 'Estudos', category: 'essenciais', keywords: 'leitura livro aprender' },
  { key: 'wallet', label: 'Finanças', category: 'essenciais', keywords: 'dinheiro carteira gastos' },
  { key: 'compass', label: 'Projetos', category: 'essenciais', keywords: 'direcao rumo exploracao' },
  { key: 'landmark', label: 'Cívico', category: 'essenciais', keywords: 'politica cidade governo publico' },
  { key: 'layers', label: 'Sistemas', category: 'essenciais', keywords: 'estrutura processos organizacao' },
  { key: 'target', label: 'Foco', category: 'essenciais', keywords: 'meta objetivo alvo' },
  { key: 'pen', label: 'Escrita', category: 'essenciais', keywords: 'texto redacao diario autor' },
  { key: 'folder', label: 'Arquivo', category: 'essenciais', keywords: 'pasta documentos referencia' },

  // Vida e saúde
  { key: 'home', label: 'Casa', category: 'vida', keywords: 'lar moradia domestico reforma' },
  { key: 'users', label: 'Família e relações', category: 'vida', keywords: 'amigos comunidade pessoas social' },
  { key: 'dumbbell', label: 'Exercícios', category: 'vida', keywords: 'academia esporte treino corpo' },
  { key: 'stethoscope', label: 'Médico e exames', category: 'vida', keywords: 'consulta clinica terapia cuidado' },
  { key: 'utensils', label: 'Alimentação', category: 'vida', keywords: 'cozinha receita nutricao comida' },
  { key: 'coffee', label: 'Lazer e pausa', category: 'vida', keywords: 'descanso cafe rotina hobby' },
  { key: 'leaf', label: 'Natureza', category: 'vida', keywords: 'equilibrio jardim sustentabilidade' },
  { key: 'sun', label: 'Bem-estar', category: 'vida', keywords: 'energia espiritualidade humor dia' },
  { key: 'dog', label: 'Pets', category: 'vida', keywords: 'cachorro gato animal cuidado' },

  // Trabalho e estudo
  { key: 'graduation', label: 'Formação', category: 'trabalho', keywords: 'curso faculdade diploma aula' },
  { key: 'brain', label: 'Mente e reflexão', category: 'trabalho', keywords: 'psicologia filosofia pensamento' },
  { key: 'lightbulb', label: 'Ideias', category: 'trabalho', keywords: 'inovacao criatividade insight' },
  { key: 'code', label: 'Tecnologia', category: 'trabalho', keywords: 'programacao software codigo app' },
  { key: 'cpu', label: 'Automação e IA', category: 'trabalho', keywords: 'hardware digital ferramentas' },
  { key: 'chart', label: 'Indicadores', category: 'trabalho', keywords: 'dados metricas analise grafico' },
  { key: 'piggy', label: 'Reserva e investimentos', category: 'trabalho', keywords: 'poupanca patrimonio futuro' },
  { key: 'scale', label: 'Direito e ética', category: 'trabalho', keywords: 'justica leis contratos equilibrio' },
  { key: 'building', label: 'Institucional', category: 'trabalho', keywords: 'empresa escritorio organizacao' },

  // Cultura e criação
  { key: 'music', label: 'Música', category: 'cultura', keywords: 'som instrumento playlist show' },
  { key: 'camera', label: 'Fotografia', category: 'cultura', keywords: 'imagem foto registro visual' },
  { key: 'film', label: 'Cinema e vídeo', category: 'cultura', keywords: 'filme serie documentario audiovisual' },
  { key: 'mic', label: 'Áudio e podcast', category: 'cultura', keywords: 'voz entrevista fala radio' },
  { key: 'palette', label: 'Arte e design', category: 'cultura', keywords: 'pintura estetica visual criacao' },
  { key: 'globe', label: 'Idiomas e mundo', category: 'cultura', keywords: 'internacional cultura lingua' },

  // Rotina e mundo
  { key: 'plane', label: 'Viagens', category: 'organizacao', keywords: 'ferias turismo voo roteiro' },
  { key: 'car', label: 'Mobilidade', category: 'organizacao', keywords: 'carro transporte veiculo manutencao' },
  { key: 'map', label: 'Cidade e território', category: 'organizacao', keywords: 'localizacao mapa bairro regiao' },
  { key: 'calendar', label: 'Agenda e ciclos', category: 'organizacao', keywords: 'eventos datas planejamento' },
  { key: 'shield', label: 'Segurança e patrimônio', category: 'organizacao', keywords: 'protecao seguro privacidade' },
  { key: 'wrench', label: 'Manutenção e ofício', category: 'organizacao', keywords: 'ferramentas conserto bricolagem' },
];

export function isValidAreaIconKey(value: unknown): value is AreaIconKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ICON_MAP, value);
}

interface AreaIconProps {
  icon: AreaIconKey;
  className?: string;
  strokeWidth?: number;
}

export function AreaIcon({ icon, className = 'w-4 h-4', strokeWidth = 1.75 }: AreaIconProps) {
  const IconComp = ICON_MAP[icon] ?? Folder;
  return <IconComp className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
}
