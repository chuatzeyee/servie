import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { KeyRegistryComponent } from './key-registry.component';

describe('KeyRegistryComponent', () => {
  it('no longer waits for the keys once the tab is left', () => {
    TestBed.configureTestingModule({
      imports: [KeyRegistryComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations()],
    });
    const fixture = TestBed.createComponent(KeyRegistryComponent);
    fixture.detectChanges();
    const keys = TestBed.inject(HttpTestingController).expectOne('/api/keys');
    fixture.destroy();
    expect(keys.cancelled).toBeTrue();
  });
});
