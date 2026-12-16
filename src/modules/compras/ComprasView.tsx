import React from 'react';
import { ShoppingListView } from '../financeiro/components/views/ShoppingListView';

interface ComprasViewProps {
  onToast?: (message: string) => void;
}

export const ComprasView: React.FC<ComprasViewProps> = ({ onToast }) => {
  return <ShoppingListView onToast={onToast} />;
};
