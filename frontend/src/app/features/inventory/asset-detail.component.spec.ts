import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AuthService } from '../../core/auth.service';
import { Asset } from '../../core/models';
import { ReferenceService } from '../../core/reference.service';
import { AssetDetailComponent } from './asset-detail.component';

describe('AssetDetailComponent', () => {
  it("stamps the network's key until the list has loaded, then its name and colour", async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), { provide: AuthService, useValue: { user: () => null, can: () => false } }],
    });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(AssetDetailComponent);
    f.componentInstance.assetInput = {
      id: 1, inventory_number: 'PC-1', asset_type: 'laptop', network: 'guest', stage: 'new', barcode: '', rfid_tag: '', warehouse: { name: 'Store' },
    } as Asset;
    f.detectChanges();
    const stamp = (): HTMLElement => (f.nativeElement as HTMLElement).querySelector<HTMLElement>('.stamp')!;
    const tones = (): string[] => stamp().className.split(' ').filter((c) => !c.startsWith('ng-')); // Angular's animations add one
    expect([stamp().textContent, ...tones()]).toEqual(['guest', 'stamp']);

    const done = TestBed.inject(ReferenceService).load();
    const networks = [{ key: 'guest', name: 'Visitors', colour: 'amber', classification: '', sort: 0 }];
    http.expectOne('/api/reference').flush({ success: true, data: { networks, sites: [], categories: [] }, error: null });
    await done;
    f.detectChanges();
    expect([stamp().textContent, ...tones()]).toEqual(['Visitors', 'stamp', 'stamp-amber']);
  });
});
