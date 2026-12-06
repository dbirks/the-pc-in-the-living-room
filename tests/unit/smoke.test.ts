import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';
import App from '../../src/App';

describe('smoke', () => {
  it('renders the child home screen at /', () => {
    render(createElement(App));
    expect(screen.getByTestId('child-home')).toBeTruthy();
  });
});
